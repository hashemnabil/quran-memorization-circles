import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const credentials = process.env.SCHOOL_TEST_CREDENTIALS;
if (!credentials) throw new Error('Provide the isolated school test credentials file.');
const { admin, supervisor, password } = JSON.parse(await readFile(credentials, 'utf8'));
const api = (process.env.SCHOOL_TEST_API_ORIGIN ?? 'http://127.0.0.1:3000') + '/api';

async function request(path, method = 'GET', body, token) {
  const response = await fetch(api + path, {
    method,
    headers: {
      ...(body && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: 'Bearer ' + token }),
    },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, data: response.status === 204 ? undefined : await response.json() };
}

async function login(username) {
  const result = await request('/auth/login', 'POST', { username, password });
  assert.equal(result.status, 200);
  return result.data.accessToken;
}

const manage = '/school-admissions/manage';
const root = '/school-admissions';
const token = await login(admin);
const other = await login(supervisor);
assert.equal((await request(manage + '/forms')).status, 401);
assert.equal((await request(manage + '/forms', 'GET', undefined, other)).status, 403);

const form = {
  title: 'نموذج اختبار الالتحاق',
  summary: 'بيانات تحقق معزولة',
  open: false,
  fields: [{ key: 'applicant', label: 'اسم المتقدم', type: 'text', required: true, options: [] }],
};
const created = await request(manage + '/forms', 'POST', form, token);
assert.equal(created.status, 201);
const formId = created.data.id;
const paths = { form: manage + '/forms/' + formId, submit: root + '/apply/' + formId };
const answers = { applicant: 'اسم اختباري' };
assert.equal((await request(paths.submit, 'POST', { answers, consent: true })).status, 404);
assert.equal((await request(paths.form, 'PATCH', { ...form, open: true }, token)).status, 200);
assert((await request(root + '/forms')).data.some(item => item.id === formId));
assert.equal((await request(paths.submit, 'POST', { answers: { unexpected: 'غير معتمد' }, consent: true })).status, 400);
assert.equal((await request(paths.submit, 'POST', { answers, consent: false })).status, 400);

const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
assert.equal((await request(paths.submit, 'POST', { answers, consent: true, attachment: pdf.toString('base64') })).status, 400);
const document = { key: 'document', label: 'وثيقة التسجيل', type: 'attachment', required: true };
assert.equal((await request(paths.form, 'PATCH', { ...form, open: true, fields: [...form.fields, document] }, token)).status, 200);
assert.equal((await request(paths.submit, 'POST', { answers, consent: true })).status, 400);
const submitted = await request(paths.submit, 'POST', { answers, consent: true, attachment: pdf.toString('base64') });
assert.equal(submitted.status, 201);
const receipt = submitted.data.receipt;
const detail = manage + '/applications/' + receipt;
assert.deepEqual((await request(root + '/track', 'POST', { receipt })).data, { status: 'NEW', instruction: '' });
assert.equal((await request(detail, 'GET', undefined, other)).status, 403);
const adminDetail = await request(detail, 'GET', undefined, token);
assert.equal(adminDetail.data.hasAttachment, true);
assert.equal('attachmentKey' in adminDetail.data, false);
const download = async session => fetch(api + detail + '/attachment', {
  headers: session ? { Authorization: 'Bearer ' + session } : {},
});
assert.equal((await download()).status, 401);
assert.equal((await download(other)).status, 403);
const attachment = await download(token);
assert.equal(attachment.status, 200);
assert.match(attachment.headers.get('cache-control'), /no-store/);
assert.deepEqual(Buffer.from(await attachment.arrayBuffer()), pdf);
assert.deepEqual(adminDetail.data.answers, [{ label: 'اسم المتقدم', value: answers.applicant }]);
assert.equal((await request(detail, 'PATCH', { status: 'ACCEPTED', instruction: '  ' }, token)).status, 400);
assert.equal((await request(detail, 'PATCH', { status: 'ACCEPTED', instruction: 'راجع الإدارة' }, token)).status, 200);
assert.deepEqual((await request(root + '/track', 'POST', { receipt })).data, { status: 'ACCEPTED', instruction: 'راجع الإدارة' });
assert.equal((await request(paths.form, 'DELETE', undefined, token)).status, 409);
assert.equal((await request(paths.form, 'PATCH', form, token)).status, 200);
assert(!(await request(root + '/forms')).data.some(item => item.id === formId));
console.log('Admission form lifecycle, submission, restricted review and private status lookup passed');
