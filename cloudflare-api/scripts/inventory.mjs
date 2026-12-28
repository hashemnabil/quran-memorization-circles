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
          [/^\/api\/(?:preparations(?:\/:id(?:\/(?:complete|reopen))?)?|profile-reviews(?:\/:id\/decision)?|moderation\/(?:reports(?:\/:id\/decision)?|stats))$/, ['Get', 'Post', 'Patch', 'Delete'], 'preparation_assignments, profile_reviews, moderation_reports, moderation_actions, users, students, teacher_profiles, refresh_tokens'],
          [/^\/api\/recitations\/(?:surahs|learning-settings|history\/:date\/:circleId|student\/:studentId\/progress|points-audit)$/, ['Get', 'Patch'], 'recitations, surah_completions, students, circles, circle_teachers, school_settings, users, refresh_tokens'],
          [/^\/api\/exams(?:\/(?:upcoming|stats|sections|request-committees|examiners|grading-settings|eligibility\/:studentId(?:\/path)?|milestones\/:studentId(?:\/:sectionId)?|combined-milestones\/:studentId\/:stageCode|committees\/:id\/grading-settings|requests-summary|student-requests|requests(?:\/:id(?:\/(?:cancel|reject|schedule))?)?|:id(?:\/(?:absent|result))?))?$/, ['Get', 'Post', 'Patch', 'Delete'], 'exams, exam_requests, exam_sections, exam_committees, exam_milestone_records, students, users, refresh_tokens'],
          [/^\/api\/reports(?:\/export)?$/, ['Get'], 'attendance, circles, course_attendance, course_enrollments, courses, exams, recitations, students, users, refresh_tokens'],
          [/^\/api\/schedules\/(?:duties(?:\/:id)?|media(?:\/:id)?|teachers)$/, ['Get', 'Post', 'Patch', 'Delete'], 'media_plans, notifications, teacher_duties, teacher_duty_assignments, users, refresh_tokens'],
          [/^\/api\/certificates\/(?:issue|issued|mine|monthly-report-data|monthly-reports\/issue|requests(?:\/(?:mine|:id\/decision))?|templates(?:\/:id\/deactivate)?)$/, ['Get', 'Post', 'Patch'], 'certificate_records, certificate_templates, notifications, student_file_requests, students, users, refresh_tokens'],
          [/^\/api\/school-services\/(?:reviews(?:\/:id\/report)?|admin\/(?:reviews(?:\/:id)?|support(?:\/:id(?:\/reply)?)?|newsletter(?:\/:id)?|newsletter-campaigns(?:\/:id\/send)?|certificates(?:\/:id)? )|support(?:\/status)?|contact|newsletter(?:\/(?:confirm|status|unsubscribe))?|verify)$/, ['Get', 'Post', 'Patch', 'Delete'], 'support_tickets, ticket_messages, public_school_reviews, school_newsletter_subscriptions, school_newsletter_campaigns, certificate_records, users, refresh_tokens'],
          [/^\/api\/(?:founder-assets(?:\/:id(?:\/(?:content|disable|private-content))?|\/choices(?:\/:kind)?)?|founder\/(?:audit|overview|school|system)|popup-announcements(?:\/:id(?:\/(?:event|public-event|notify|readers))?|\/(?:active|manage|public|save)))$/, ['Get', 'Post', 'Patch', 'Put'], 'founder_assets, presentation_choices, announcements, announcement_receipts, users, notifications, activity_logs, refresh_tokens'],
          [/^\/api\/registry\/(?:access|me|admin\/(?:export|import|stats|template|users(?:\/:id(?:\/active|\/invitation)?)?))$/, ['Get', 'Post', 'Patch', 'Delete'], 'registry_users, users, refresh_tokens'],
          [/^\/api\/sms\/(?:campaigns(?:\/:id(?:\/send)?)?|templates(?:\/:id)?)$/, ['Get', 'Post', 'Patch', 'Delete'], 'sms_campaigns, sms_messages, sms_templates, notifications, students, users, refresh_tokens'],
          [/^\/api\/recitations(?:\/(?:history|grading-settings|surahs|learning-settings|points-audit|history\/:date\/:circleId|student\/:studentId\/progress|:id(?:\/tajweed)?))?$/, ['Get', 'Post', 'Patch', 'Delete'], 'recitations, surah_completions, students, circles, circle_teachers, users, refresh_tokens'],
          [/^\/api\/community\/(?:media(?:\/:id)?|profile-cover)$/, ['Get', 'Post', 'Delete'], 'CommunityMedia, users, refresh_tokens'],
          [/^\/api\/students\/:id\/(?:account(?:\/active|\/reset-password)?|photo|surahs(?:\/:completionId)?)$/, ['Post', 'Patch', 'Delete'], 'students, users, surah_completions, refresh_tokens'],
          [/^\/api\/(?:support(?:\/(?:public|staff|stats|account-deletion(?:\/:id\/complete)?|:id(?:\/reply)?))?|suspensions(?:\/:id(?:\/(?:approve|cancel|reject|return))?)?)$/, ['Get', 'Post', 'Patch'], 'support_tickets, ticket_messages, suspension_requests, students, users, refresh_tokens'],
          [/^\/api\/(?:teachers(?:\/:id)?|transfers(?:\/:id(?:\/(?:approve|cancel|reject))?|\/students|\/teachers(?:\/swap)?))$/, ['Get', 'Post', 'Patch', 'Delete'], 'teacher_profiles, transfer_requests, circle_teachers, circles, students, users, refresh_tokens'],
          [/^\/api\/(?:sync-all(?:\/delta)?|school-donations\/submit|school-media\/manage\/:id|profile-reviews\/me|suspensions\/(?:active|students\/:studentId\/return))$/, ['Get', 'Post', 'Delete'], 'sync_changes, processed_operations, support_tickets, school_media, profile_reviews, suspension_requests, students, users, refresh_tokens'],
          [/^\/api\/students(?:\/accounts(?:\/(?:export|export-with-temporary-passwords|reset-password-bulk))?|\/bulk-delete|\/credentials-export|\/import-excel|\/import-template|\/me\/questionnaire)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'students, users, refresh_tokens, attendance, circles, courses, recitations, surah_completions'],
          [/^\/api\/sms\/(?:campaigns\/:id\/retry|communications|import|preview|readiness|recipients|send|templates\/:kind)$/, ['Get', 'Post', 'Patch'], 'sms_campaigns, sms_messages, sms_templates, notifications, students, users, refresh_tokens'],
          [/^\/api\/community\/(?:bio|nickname)$/, ['Patch'], 'users, refresh_tokens'],
          [/^\/api\/uploads$/, ['Delete'], 'users, students, circles, conversation_members, refresh_tokens'],
          [/^\/api\/school-services\/admin\/certificates(?:\/:id)?$/, ['Get', 'Post', 'Delete'], 'certificate_records, users, refresh_tokens'],
          [/^\/api\/students\/:id$/, ['Delete'], 'students, users, refresh_tokens'],
          [/^\/api\/teachers\/my-overview$/, ['Get'], 'teacher_profiles, attendance, circles, students, users, refresh_tokens'],
          [/^\/api\/transfers$/, ['Get'], 'transfer_requests, students, circles, users, refresh_tokens'],
          [/^\/api\/(?:school-cms\/(?:published|manage|dashboard|publish)|school-donations\/(?:totals\/:campaign|admin(?:\/:id(?:\/file)?)?))$/, ['Get', 'Post', 'Patch'], 'school_site_configuration, school_content, school_media, school_admission_forms, support_tickets, public_school_reviews, school_donation_receipts, users, refresh_tokens'],
          [/^\/api\/community\/(?:stories(?:\/:id(?:\/(?:replies|direct-reply|view|like))?)?|school\/follow(?:ers)?|users\/:id)$/, ['Get', 'Post', 'Delete'], 'CommunityStory, CommunityStoryView, CommunityStoryReply, SchoolFollow, users, refresh_tokens'],
          [/^\/api\/community\/(?:capabilities|preferences|directory|school|feed|posts(?:\/:id)?|comments\/:id(?:\/like|\/replies)?|posts\/:id\/(?:like|comments))$/, ['Get', 'Post', 'Patch', 'Delete'], 'CommunityPost, CommunityLike, CommunityComment, CommunityCommentLike, users, school_settings, conversation_members, conversations, refresh_tokens'],
          [/^\/api\/meetings(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'meetings, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/examCommittees(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'exam_committees, exams, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/media-activities(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'media_activities, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/meetings(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'meetings, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/examCommittees(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'exam_committees, exams, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/media-activities(?:\/:id)?$/, ['Get', 'Post', 'Patch', 'Delete'], 'media_activities, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/staff-attendance(?:\/(?:history(?:\/:date)?|summary|sheet))?$/, ['Get', 'Post'], 'staff_attendance, users, activity_logs, teacher_profiles, refresh_tokens'],
          [/^\/api\/hadiths$/, ['Get', 'Post'], 'hadiths, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/students\/:studentId\/plans(?:\/:id(?:\/progress)?)?$/, ['Get', 'Post', 'Patch'], 'memorization_plans, memorization_progress, students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/circles\/:id$/, ['Delete'], 'circles, circle_teachers, students, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses\/bulk-delete$/, ['Post'], 'courses, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/students\/(?:me|:id)\/history$/, ['Get'], 'students, circles, circle_teachers, circle_memberships, suspension_requests, student_evaluations, exams, exam_sections, exam_sections_on_exams, attendance, recitations, guardian_summons, sms_messages, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/attendance\/(?:absence-permissions|summons)$/, ['Get', 'Post'], 'absence_permission_requests, guardian_summons, students, users, notifications, activity_logs, refresh_tokens'],
          [/^\/api\/attendance\/absence-permissions\/:id\/(?:approve|reject)$/, ['Patch'], 'absence_permission_requests, attendance, staff_attendance, students, users, notifications, activity_logs, refresh_tokens'],
          [/^\/api\/attendance\/(?:offline-bundle|sheet|history(?:\/:date\/:circleId)?|circle\/:circleId\/summary)$/, ['Get'], 'attendance, students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/settings(?:\/(?:public|donations))?$/, ['Get', 'Patch'], 'school_settings, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/settings\/logo$/, ['Post', 'Delete'], 'school_settings, activity_logs, users, teacher_profiles, refresh_tokens; R2'],
          [/^\/api\/offline-sync\/(?:bootstrap|changes)$/, ['Get'], 'students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/notifications\/recipients$/, ['Get'], 'users, students, circles, teacher_profiles, refresh_tokens'],
          [/^\/api\/notifications\/broadcast$/, ['Post'], 'notifications, users, students, circles, sync_changes, teacher_profiles, refresh_tokens'],
          [/^\/api\/notifications\/:id$/, ['Delete'], 'notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/chat(?:\/|$)/, ['Get', 'Post', 'Patch', 'Delete'], 'conversations, conversation_members, messages, notifications, users, user_activity, CommunityMedia, CommunityPost, refresh_tokens'],
          [/^\/api\/sync\/(?:snapshot|changes)$/, ['Get'], 'sync_changes, students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/sync\/push$/, ['Post'], 'processed_operations, attendance, students, circles, circle_teachers, notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/attendance$/, ['Post'], 'attendance, students, circles, circle_teachers, activity_logs, notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/attendance\/:id$/, ['Patch'], 'attendance, students, circles, circle_teachers, activity_logs, notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses\/:id\/(?:students|attendance)$/, ['Post'], 'courses, course_enrollments, course_attendance, students, activity_logs, notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/courses\/:id\/students\/:studentId$/, ['Delete'], 'course_enrollments, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/circles$/, ['Post'], 'circles, circle_teachers, teacher_profiles, users, activity_logs, notifications, refresh_tokens'],
          [/^\/api\/circles\/:id(?:\/(?:primary-teacher|supervisor))?$/, ['Patch'], 'circles, circle_teachers, students, users, teacher_profiles, activity_logs, notifications, refresh_tokens'],
          [/^\/api\/circles\/:id\/assistants$/, ['Post'], 'circles, circle_teachers, users, teacher_profiles, activity_logs, notifications, refresh_tokens'],
          [/^\/api\/circles\/:id\/teachers\/:teacherId$/, ['Delete'], 'circles, circle_teachers, users, teacher_profiles, activity_logs, notifications, refresh_tokens'],
          [/^\/api\/students\/(?:me|:id(?:\/(?:notes|evaluations))?)$/, ['Get'], 'students, circles, attendance, recitations, exams, suspension_requests, student_notes, student_evaluations, course_enrollments, guardian_summons, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/students\/:id(?:\/(?:approval|evaluation))?$/, ['Patch'], 'students, circles, circle_memberships, student_evaluations, activity_logs, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/students\/:id\/notes$/, ['Post'], 'student_notes, students, circles, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/students\/:id\/notes\/:noteId$/, ['Delete'], 'student_notes, students, circles, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/dashboard\/overview$/, ['Get'], 'students, circles, circle_teachers, attendance, recitations, exams, suspension_requests, transfer_requests, support_tickets, activity_logs, guardian_summons, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/uploads\/(?:avatar|image|group-r2\/:conversationId)$/, ['Post'], 'users, teacher_profiles, refresh_tokens, conversation_members, conversations; R2'],
          [/^\/api\/uploads\/(?:private-r2\/:filename|public-r2\/:folder\/:filename|group-r2\/:conversationId\/:filename)$/, ['Get'], 'users, students, circles, teacher_profiles, refresh_tokens, conversation_members, conversations; R2'],
          [/^\/api\/school-media\/(?:manage(?:\/:id\/file)?|files\/:id)$/, ['Get'], 'school_media, users, teacher_profiles, refresh_tokens; R2 or legacy Cloudinary'],
          [/^\/api\/school-media\/manage$/, ['Post'], 'school_media, users, teacher_profiles, refresh_tokens; R2'],
          [/^\/api\/school-media\/manage\/:id$/, ['Patch'], 'school_media, school_content, school_site_configuration, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/notifications(?:\/unread-count)?$/, ['Get'], 'notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/notifications\/(?:read-all|:id\/read)$/, ['Patch'], 'notifications, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/activity\/privacy$/, ['Get', 'Patch'], 'user_activity, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/push\/config$/, ['Get'], 'users, teacher_profiles, refresh_tokens'],
          [/^\/api\/push\/devices$/, ['Post', 'Delete'], 'push_devices, push_deliveries, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/sync\/scope$/, ['Get'], 'students, circles, circle_teachers, users, teacher_profiles, refresh_tokens'],
          [/^\/api\/sync-all\/watermark$/, ['Get'], 'sync_changes, users, teacher_profiles, refresh_tokens'],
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
  'Additional Worker endpoints include POST /api/courses/:id/students/bulk-unenroll and the signed school-media endpoints. The staging Socket.IO WebSocket adapter is opt-in and does not provide polling.', '',
  'Bootstrap also configures Swagger, Express middleware and the legacy static /uploads/ mount. Socket.IO events and background jobs require separate compatibility checks.', '',
].join('\n'));
