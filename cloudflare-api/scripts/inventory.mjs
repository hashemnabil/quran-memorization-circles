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
        const migrated = route === '/api/health' && name(handler) === 'Get';
        routes.push([name(handler).toUpperCase(), route, access, migrated ? 'SELECT 1' : candidates,
          migrated ? 'Local' : 'Pending', migrated ? 'Hono + D1 readiness' : 'Worker route + service',
          file + '#' + member.name.getText()]);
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
  'Access lists decorator metadata. Per-record policies and inline checks require source review. Table candidates are controller-level references from the controller and direct imports. Each pending handler still needs confirmation of its exact reads and writes, including indirect dependencies.', '',
  '| Method | Path | Access metadata | Candidate tables | Status | Worker implementation | Source under backend/src |',
  '| --- | --- | --- | --- | --- | --- | --- |',
  ...rows, '', '## Additional source inventory', '', ...infrastructure, '',
  'Bootstrap also configures Swagger, Express middleware and the legacy static /uploads/ mount. Socket.IO events and background jobs require separate compatibility checks.', '',
].join('\n'));
