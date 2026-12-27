import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = path.resolve(import.meta.dirname, '../../backend/src');
const schema = readFileSync(path.join(root, '../prisma/schema.prisma'), 'utf8');
const tables = [...schema.matchAll(/^model (\w+) \{([\s\S]*?)^\}/gm)].map(([, model, fields]) => [
  model[0].toLowerCase() + model.slice(1), /@@map\("([^"]+)"\)/.exec(fields)?.[1] ?? model,
]);
const files = readdirSync(root, { recursive: true }).filter(file => file.endsWith('.ts') && !file.endsWith('.test.ts'));
const sources = new Map(files.map(file => {
  const absolute = path.join(root, file);
  return [absolute, ts.createSourceFile(absolute, readFileSync(absolute, 'utf8'), ts.ScriptTarget.Latest, true)];
}));
const decorators = node => (ts.getDecorators(node) ?? []).map(decorator => decorator.expression)
  .filter(ts.isCallExpression);
const name = decorator => decorator.expression.getText();
function routeFragment(decorator) {
  const argument = decorator.arguments[0];
  if (!argument) return '';
  if (!ts.isStringLiteral(argument)) throw new Error('Nonliteral route: ' + decorator.getText());
  return argument.text.replace(/^\/+|\/+$/g, '');
}

const routes = [];
const controllers = new Set();
const workerTables = new Map([
  ['auth/auth.controller.ts#changePassword', 'users, teacher_profiles, refresh_tokens, login_limits, activity_logs'],
  ['auth/auth.controller.ts#login', 'users, teacher_profiles, refresh_tokens, login_limits, activity_logs'],
  ['auth/auth.controller.ts#logout', 'users, teacher_profiles, refresh_tokens'],
  ['auth/auth.controller.ts#me', 'users, teacher_profiles, refresh_tokens, circles'],
  ['auth/auth.controller.ts#updateProfile', 'users, teacher_profiles, refresh_tokens, activity_logs'],
  ['auth/auth.controller.ts#refresh', 'users, teacher_profiles, refresh_tokens'],
  ['users/users.controller.ts#directory', 'users, teacher_profiles, refresh_tokens, students, circles, circle_teachers'],
  ['users/users.controller.ts#staff', 'users, teacher_profiles, refresh_tokens, circles, circle_teachers, courses'],
  ['users/users.controller.ts#stats', 'users, teacher_profiles, refresh_tokens'],
  ['users/users.controller.ts#findAll', 'users, teacher_profiles, refresh_tokens'],
  ['users/users.controller.ts#findOne', 'users, teacher_profiles, refresh_tokens, circles'],
  ...['create', 'update', 'resetPassword', 'activate', 'deactivate', 'removeMany', 'remove'].map(handler =>
    ['users/users.controller.ts#' + handler, 'users, teacher_profiles, refresh_tokens, activity_logs']),
]);
const verbs = new Set(['Get', 'Post', 'Put', 'Patch', 'Delete', 'All', 'Head', 'Options']);
for (const source of sources.values()) {
  for (const statement of source.statements.filter(ts.isClassDeclaration)) {
    const classDecorators = decorators(statement);
    const controller = classDecorators.find(decorator => name(decorator) === 'Controller');
    if (!controller) continue;
    const file = path.relative(root, source.fileName).replaceAll('\\', '/');
    controllers.add(file);
    const imports = source.statements.filter(ts.isImportDeclaration).map(statement => statement.moduleSpecifier.text)
      .filter(specifier => specifier.startsWith('.'))
      .map(specifier => sources.get(path.resolve(path.dirname(source.fileName), specifier + '.ts'))?.text ?? '');
    const dependencies = [source.text, ...imports].join('\n');
    const candidates = tables.filter(([delegate]) => new RegExp('\\.' + delegate +
      '\\.(find\\w*|create\\w*|update\\w*|delete\\w*|count|upsert|aggregate|groupBy)\\(').test(dependencies))
      .map(([, table]) => table).sort().join(', ') || 'Manual trace';
    for (const member of statement.members.filter(ts.isMethodDeclaration)) {
      const methodDecorators = decorators(member);
      const access = [...classDecorators, ...methodDecorators]
        .filter(decorator => ['Roles', 'Public', 'UseGuards'].includes(name(decorator)))
        .map(decorator => decorator.getText()).join(' / ') || 'JWT';
      for (const handler of methodDecorators.filter(decorator => verbs.has(name(decorator)))) {
        const route = ['', 'api', routeFragment(controller), routeFragment(handler)].filter((fragment, index) => !index || fragment).join('/');
        const sourceHandler = file + '#' + member.name.getText();
        const readiness = route === '/api/health' && name(handler) === 'Get';
        const academicTables = [
          [/^\/api\/announcements(?:\/|$)/, ['Get', 'Post', 'Patch', 'Delete'], 'announcements, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/school-admissions(?:\/|$)/, ['Get', 'Post', 'Patch', 'Delete'], 'school_admission_forms, school_admission_applications, admission_request_limits, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/school-content(?:\/|$)/, ['Get', 'Post', 'Patch', 'Delete'], 'school_content, school_media, school_site_configuration, students, users, teacher_profiles, refresh_tokens, circles, attendance, school_admission_applications'],
          [/^\/api\/students$/, ['Get'], 'students, course_enrollments, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/attendance(?:\/stats)?$/, ['Get'], 'attendance, students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/circles(?:\/options|\/:id(?:\/history)?)?$/, ['Get'], 'circles, circle_teachers, circle_memberships, students, attendance, recitations, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses(?:\/stats|\/:id(?:\/attendance\/(?:sheet|history|:date))?)?$/, ['Get'], 'courses, course_enrollments, course_attendance, students, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses$/, ['Post'], 'courses, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses\/:id$/, ['Patch', 'Delete'], 'courses, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/dashboard\/(?:activity|honor-roll(?:\/circles?)?|student-ranking)$/, ['Get'], 'activity_logs, circles, circle_teachers, students, attendance, recitations, surah_completions, users, teacher_profiles, refresh_tokens'],
        ];
        const verifiedTables = workerTables.get(sourceHandler) ??
          academicTables.find(([pattern, methods]) => pattern.test(route) && methods.includes(name(handler)))?.[2];
        routes.push([name(handler).toUpperCase(), route, access, readiness ? 'SELECT 1' : verifiedTables ?? candidates,
          readiness || verifiedTables ? 'Local' : 'Pending',
          readiness ? 'Hono + D1 readiness' : verifiedTables ? 'Hono + D1' : 'Worker route + service',
          sourceHandler]);
      }
    }
  }
}

const rows = routes.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]))
  .map(row => '| ' + row.map(cell => cell.replaceAll('|', '\\|').replace(/\s+/g, ' ')).join(' | ') + ' |');
const infrastructure = files.map(file => file.replaceAll('\\', '/'))
  .filter(file => /(?:^|\/)(?:dto|guards)(?:\/|\.)|(?:guard|interceptor|gateway|module|controller)\.ts$/.test(file))
  .filter(file => !controllers.has(file)).sort().map(file => '- ' + file);

writeFileSync(new URL('../../docs/CLOUDFLARE_BACKEND_MIGRATION_MAP.md', import.meta.url), [
  '# Cloudflare backend migration map', '',
  routes.length + ' HTTP handler mappings across ' + controllers.size + ' source files.', '',
  'Access lists decorator metadata. Per-record policies and inline checks require source review. Local rows list Worker tables at the route or route-family level, including authentication middleware as applicable. Pending rows list controller-level candidates from the controller and direct imports. Each pending handler still needs confirmation of its exact reads and writes, including indirect dependencies.', '',
  '| Method | Path | Access metadata | Candidate tables | Status | Worker implementation | Source under backend/src |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows, '', 'The Worker also provides GET /api/users/me as an alias for the current profile, subject to the normal users-route session guard.', '', '## Additional source inventory', '', ...infrastructure, '',
  'Bootstrap also configures Swagger, Express middleware and the legacy static /uploads/ mount. Socket.IO events and background jobs require separate compatibility checks.', '',
].join('\n'));
