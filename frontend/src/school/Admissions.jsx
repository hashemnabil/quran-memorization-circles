import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { schoolPath } from './routes';
import { schoolShareUrl } from '@/lib/app-links';

const endpoint = '/school-admissions/';
const statuses = { NEW: 'جديد', REVIEW: 'قيد المراجعة', ACCEPTED: 'مقبول', REJECTED: 'غير مقبول' };
const types = { text: 'نص', tel: 'هاتف', email: 'بريد إلكتروني', date: 'تاريخ', textarea: 'نص طويل', select: 'قائمة خيارات', attachment: 'وثيقة PDF' };
const formKinds = { MEMORIZATION: 'تحفيظ', COURSE: 'دورة', CONTEST: 'مسابقة', PROGRAM: 'برنامج آخر' };
export const isAdmissionPublic = route => ['apply', 'apply-form', 'apply-success', 'track'].includes(route);
export const isAdmissionAdmin = route => ['admin-forms', 'admin-form-builder', 'admin-applications', 'admin-application'].includes(route);

function useAdmissionQuery(path, active = true) {
  return useQuery({
    queryKey: ['school-admissions', path],
    meta: { persistOffline: !path.startsWith('manage/') },
    enabled: active,
    retry: false,
    queryFn: async ({ signal }) => (await api.get(endpoint + path, { signal })).data,
  });
}

function Status({ query }) {
  return query.isPending ? <p role="status">جارٍ التحميل…</p> : query.isError ? <p role="alert">تعذر الوصول إلى البيانات.</p> : null;
}

function MutationError({ mutation, message = 'تعذّر إتمام العملية.' }) {
  if (!mutation.isError) return null;
  const { status, data } = mutation.error?.response ?? {};
  let explanation = message;
  if (status === 401) explanation = 'انتهت جلسة الدخول. سجّل الدخول مرة أخرى ثم أعد المحاولة.';
  else if (status === 403) explanation = 'حسابك لا يملك صلاحية تنفيذ هذه العملية.';
  else if (status === 404) explanation = 'العنصر غير متاح. حدّث الصفحة وتحقق من الرابط.';
  else if ([400, 409, 429].includes(status) && typeof data?.message === 'string' && /[\u0600-\u06ff]/.test(data.message)) explanation = data.message;
  else if (status === 409) explanation = 'تعذّر إتمام العملية بسبب تعارض. حدّث الصفحة ثم أعد المحاولة.';
  else if (status === 429) explanation = 'تكررت المحاولة عدة مرات. انتظر دقيقة ثم أعد المحاولة.';
  else if (status >= 500) explanation = 'تعذّر على الخادم إتمام العملية. أعد المحاولة بعد قليل.';
  else if (!status) explanation = 'تعذّر الاتصال بالخادم. تحقق من الاتصال ثم أعد المحاولة.';
  return <p role="alert">{explanation}{status && <> <small dir="ltr">(HTTP {status})</small></>}</p>;
}

function AdmissionLink({ route, id, children, className = 'btn outline' }) {
  const to = route === 'apply-form' && id ? publicFormPath(id) : { pathname: schoolPath(route), search: id ? '?id=' + encodeURIComponent(id) : '' };
  return <Link className={className} to={to}>{children}</Link>;
}

const publicFormPath = id => schoolPath('apply') + '/' + encodeURIComponent(id);

function ShareForm({ id, open }) {
  const [status, setStatus] = useState('');
  const url = schoolShareUrl(publicFormPath(id));
  return <div className="actions">
    <input aria-label="رابط التقديم العام" readOnly dir="ltr" value={url} onFocus={event => event.currentTarget.select()} />
    <button className="btn outline" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(url); setStatus('تم نسخ رابط التقديم.'); }
      catch { setStatus('حدد الرابط وانسخه يدويًا.'); }
    }}>نسخ الرابط</button>
    <AdmissionLink route="apply-form" id={id}>فتح نموذج التقديم</AdmissionLink>
    {!open && <small>افتح النموذج للزوار قبل مشاركة الرابط.</small>}
    {status && <span role="status">{status}</span>}
  </div>;
}

function Field({ field }) {
  const props = { name: field.key, required: field.required };
  return <label className="field">{field.label}
    {field.type === 'select' ? <select {...props} defaultValue="">
      <option value="">اختر</option>
      {field.options.map(option => <option key={option}>{option}</option>)}
    </select> : field.type === 'textarea' ? <textarea {...props} maxLength={2000} />
      : <input {...props} type={field.type} maxLength={250} />}
  </label>;
}

function ApplyForm({ form }) {
  const fields = form.fields.filter(field => field.type !== 'attachment');
  const documentField = form.fields.find(field => field.type === 'attachment');
  const navigate = useNavigate();
  const [attachmentError, setAttachmentError] = useState('');
  const submit = useMutation({
    mutationFn: async data => (await api.post(endpoint + 'apply/' + form.id, data)).data,
    onSuccess: data => navigate(schoolPath('apply-success'), { state: { receipt: data.receipt }, replace: true }),
  });
  return <div className="split">
    <div className="box">
      <h3>{form.title}</h3><p>{form.summary}</p>
      <form onSubmit={async event => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        const file = data.get('attachment');
        setAttachmentError('');
        if (file?.size && (file.size > 2 * 1024 * 1024 || !/\.pdf$/i.test(file.name))) {
          setAttachmentError('اختر مستند PDF لا يتجاوز 2 ميبيبايت.');
          return;
        }
        try {
          const attachment = file?.size ? await new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onerror = reject;
            reader.onload = () => resolve(String(reader.result).split(',')[1]);
            reader.readAsDataURL(file);
          }) : undefined;
          submit.mutate({ answers: Object.fromEntries(fields.map(field => [field.key, data.get(field.key)])), consent: data.has('consent'), attachment });
        } catch {
          setAttachmentError('تعذّرت قراءة المرفق. حاول اختيار الملف مجددًا.');
        }
      }}>
        <div className="formgrid">{fields.map(field => <Field key={field.key} field={field} />)}</div>
        {documentField && <label className="field">{documentField.label} ({documentField.required ? 'مطلوب' : 'اختياري'})
          <input name="attachment" type="file" required={documentField.required} accept="application/pdf,.pdf" />
          <small>PDF بحد أقصى 2 ميبيبايت</small>
        </label>}
        {attachmentError && <p role="alert">{attachmentError}</p>}
        <label className="check"><input required name="consent" type="checkbox" /> أوافق على معالجة البيانات لغرض الالتحاق.</label>
        <button className="btn" disabled={submit.isPending}>إرسال الطلب</button>
        <MutationError mutation={submit} message="تعذر تسجيل الطلب. تأكد من البيانات ومن أن التسجيل ما زال مفتوحًا." />
      </form>
    </div>
    <aside className="box"><h3>معلومات التسجيل</h3><p>احتفظ برقم الطلب بعد الإرسال. القبول بعد مراجعة الإدارة.</p><AdmissionLink route="track">متابعة طلب سابق</AdmissionLink></aside>
  </div>;
}

function Receipt() {
  const { state } = useLocation();
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const receipt = state?.receipt;
  if (!receipt) return <div className="box"><p>لا يوجد رقم طلب لعرضه.</p><AdmissionLink route="track">متابعة طلب سابق</AdmissionLink></div>;
  return <div className="box" style={{ maxWidth: 620, margin: 'auto', textAlign: 'center' }}>
    <h2>استلمنا طلبك</h2>
    <p>احتفظ برقم الطلب للاستعلام عن حالته.</p>
    <div dir="ltr" style={{ background: 'var(--ivory)', padding: 18, borderRadius: 10, overflowWrap: 'anywhere' }}>{receipt}</div>
    <div className="actions" style={{ justifyContent: 'center', marginTop: 15 }}>
      <button className="btn outline" onClick={async () => {
        try {
          await navigator.clipboard.writeText(receipt);
          setCopied(true);
          setCopyFailed(false);
        } catch {
          setCopyFailed(true);
        }
      }}>نسخ الرقم</button>
      <AdmissionLink route="track">متابعة طلب الالتحاق</AdmissionLink>
    </div>
    {copied && <p role="status">تم النسخ.</p>}
    {copyFailed && <p role="alert">لم يتم النسخ تلقائيًا. يمكنك تحديد الرقم ونسخه.</p>}
  </div>;
}

function Track() {
  const status = useMutation({ mutationFn: async receipt => (await api.post(endpoint + 'track', { receipt })).data });
  return <div className="box" style={{ maxWidth: 620, margin: 'auto' }}>
    <form onSubmit={event => { event.preventDefault(); status.mutate(new FormData(event.currentTarget).get('receipt')); }}>
      <label className="field">رقم الطلب<input name="receipt" dir="ltr" required maxLength={40} /></label>
      <button className="btn" disabled={status.isPending}>استعلام</button>
    </form>
    <MutationError mutation={status} message="تعذر العثور على الطلب أو إتمام الاستعلام." />
    {status.isSuccess && <div className="success" role="status"><strong>{statuses[status.data.status]}</strong><p>{status.data.instruction}</p></div>}
  </div>;
}

function PublicForms({ route, id }) {
  const detail = route === 'apply-form';
  const forms = useAdmissionQuery(detail && id ? 'forms/' + encodeURIComponent(id) : 'forms', !detail || Boolean(id));
  if (detail && !id) return <p>اختر نموذج التحاق مفتوحًا من القائمة.</p>;
  if (!forms.isSuccess) return <Status query={forms} />;
  if (detail) return <ApplyForm key={id} form={forms.data} />;
  return <div className="grid">
    {forms.data.length === 0 && <p>لا توجد نماذج التحاق مفتوحة حاليًا.</p>}
    {forms.data.map(form => <div className="box" key={form.id}>
      <span className="tag green">مفتوح</span><h3>{form.title}</h3><p>{form.summary}</p>
      <AdmissionLink route="apply-form" id={form.id} className="btn">تقديم طلب</AdmissionLink>
    </div>)}
  </div>;
}

export function AdmissionPublic({ route }) {
  const [params] = useSearchParams();
  const { pathname } = useLocation();
  const sharedId = pathname.match(/^\/website\/apply\/([a-f0-9-]{36})\/?$/i)?.[1];
  return <section className="section"><div className="wrap">
    {route === 'apply-success' ? <Receipt /> : route === 'track' ? <Track /> : <PublicForms route={route} id={sharedId ?? params.get('id')} />}
  </div></section>;
}

function FormBuilder({ initial }) {
  const [fields, setFields] = useState(initial?.fields ?? []);
  const [validation, setValidation] = useState('');
  const navigate = useNavigate();
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: data => initial ? api.patch(endpoint + 'manage/forms/' + initial.id, data) : api.post(endpoint + 'manage/forms', data),
    onSuccess: async ({ data }) => { await client.invalidateQueries({ queryKey: ['school-admissions'] }); navigate(schoolPath('admin-forms'), { state: { savedId: data.id } }); },
  });
  function updateField(index, patch) {
    setFields(previous => previous.map((field, i) => i === index ? { ...field, ...patch } : field));
  }
  function move(index, offset) {
    setFields(previous => {
      const next = [...previous];
      [next[index], next[index + offset]] = [next[index + offset], next[index]];
      return next;
    });
  }
  return <form className="box" onSubmit={event => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const title = String(data.get('title')).trim();
    const opensOn = data.get('opensOn');
    const closesOn = data.get('closesOn');
    save.reset();
    setValidation('');
    if (!title || fields.some(field => !field.label.trim())) {
      setValidation('اكتب عنوان النموذج واسمًا لكل حقل.');
      return;
    }
    if (opensOn && closesOn && opensOn > closesOn) {
      setValidation('تاريخ الإغلاق يجب أن يكون في يوم الفتح أو بعده.');
      return;
    }
    const prepared = fields.map(field => ({ ...field, label: field.label.trim(), options: field.type === 'select'
      ? (Array.isArray(field.options) ? field.options : field.options.split('\n')).map(option => option.trim()).filter(Boolean) : [] }));
    const invalidSelect = prepared.find(field => field.type === 'select'
      && (!field.options.length || field.options.length > 25 || field.options.some(option => option.length > 100)
        || new Set(field.options).size !== field.options.length));
    if (invalidSelect) {
      setValidation(`راجع حقل «${invalidSelect.label}». أدخل من خيار واحد إلى 25 خيارًا مختلفًا، كل خيار في سطر وبحد أقصى 100 حرف.`);
      return;
    }
    save.mutate({ title, summary: data.get('summary'), open: data.has('open'),
      kind: data.get('kind'), opensOn, closesOn,
      capacity: data.get('capacity') ? Number(data.get('capacity')) : null, waitlist: data.has('waitlist'),
      fields: prepared,
    });
  }}>
    <h1>{initial ? 'تحرير نموذج الالتحاق' : 'إنشاء نموذج التحاق'}</h1>
    <div className="formgrid">
      <label className="field">العنوان<input name="title" required maxLength={160} defaultValue={initial?.title} /></label>
      <label className="field">الوصف<textarea name="summary" maxLength={500} defaultValue={initial?.summary} /></label>
      <label className="field">نوع النموذج<select name="kind" defaultValue={initial?.kind ?? 'PROGRAM'}>
        {Object.entries(formKinds).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select></label>
      <label className="field">تاريخ الفتح<input type="date" name="opensOn" defaultValue={initial?.opensOn?.slice(0, 10)} /></label>
      <label className="field">تاريخ الإغلاق<input type="date" name="closesOn" defaultValue={initial?.closesOn?.slice(0, 10)} /></label>
      <label className="field">الحد الأقصى للمقاعد<input type="number" name="capacity" min={1} max={10000} defaultValue={initial?.capacity ?? ''} /></label>
    </div>
    {fields.map((field, index) => <div className="box" key={field.key}>
      <label className="field">اسم الحقل<input value={field.label} maxLength={120} required onChange={event => updateField(index, { label: event.target.value })} /></label>
      <label className="field">نوع الحقل<select value={field.type} onChange={event => updateField(index, { type: event.target.value })}>
        {Object.entries(types).map(([value, description]) => <option key={value} value={value}
          disabled={value === 'attachment' && fields.some(item => item.key !== field.key && item.type === 'attachment')}>{description}</option>)}
      </select></label>
      {field.type === 'select' && <label className="field">كل خيار في سطر<textarea value={Array.isArray(field.options) ? field.options.join('\n') : field.options} required onChange={event => updateField(index, { options: event.target.value })} /></label>}
      <label className="check"><input type="checkbox" checked={field.required} onChange={event => updateField(index, { required: event.target.checked })} /> مطلوب</label>
      <div className="actions">
        <button type="button" className="btn outline" disabled={index === 0} onClick={() => move(index, -1)}>أعلى</button>
        <button type="button" className="btn outline" disabled={index === fields.length - 1} onClick={() => move(index, 1)}>أسفل</button>
        <button type="button" className="btn outline" onClick={() => setFields(previous => previous.filter(item => item.key !== field.key))}>حذف الحقل</button>
      </div>
    </div>)}
    <div className="actions"><button type="button" className="btn outline" disabled={fields.length >= 20} onClick={() => setFields(previous => [...previous, {
      key: 'field-' + crypto.randomUUID().replaceAll('-', ''), label: '', type: 'text', required: true, options: [],
    }])}>إضافة حقل</button></div>
    <label className="check"><input name="open" type="checkbox" defaultChecked={initial?.open} /> فتح النموذج للزوار</label>
    <label className="check"><input name="waitlist" type="checkbox" defaultChecked={initial?.waitlist} /> السماح بطلبات انتظار إضافية</label>
    <button className="btn" disabled={save.isPending || !fields.length}>حفظ النموذج</button>
    {validation && <p role="alert">{validation}</p>}
    <MutationError mutation={save} message="تعذّر حفظ نموذج الالتحاق." />
  </form>;
}

function ManageForms({ id, editing }) {
  const { state } = useLocation();
  const query = useAdmissionQuery(editing && id ? 'manage/forms/' + encodeURIComponent(id) : 'manage/forms', !editing || Boolean(id));
  const client = useQueryClient();
  const [removing, setRemoving] = useState(null);
  const remove = useMutation({
    mutationFn: target => api.delete(endpoint + 'manage/forms/' + target),
    onSuccess: async () => { setRemoving(null); await client.invalidateQueries({ queryKey: ['school-admissions'] }); },
  });
  if (editing) {
    if (!id) return <FormBuilder key="new" />;
    if (!query.isSuccess) return <Status query={query} />;
    return <FormBuilder key={id} initial={query.data} />;
  }
  return <>
    <div className="section-title"><h1>نماذج الالتحاق</h1><AdmissionLink route="admin-form-builder">إنشاء نموذج</AdmissionLink></div>
    {state?.savedId && query.data?.some(form => form.id === state.savedId) && <section className="box">
      <h2>رابط نموذج التقديم</h2><ShareForm key={state.savedId} id={state.savedId} open={query.data.find(form => form.id === state.savedId).open} />
    </section>}
    <Status query={query} />
    {removing && <div className="box" role="alertdialog" aria-label="تأكيد الحذف">
      <p>حذف النموذج؟</p><button className="btn" disabled={remove.isPending} onClick={() => remove.mutate(removing)}>تأكيد الحذف</button>{' '}
      <button className="btn outline" onClick={() => { remove.reset(); setRemoving(null); }}>إلغاء</button>
      <MutationError mutation={remove} message="تعذر الحذف. أغلق النموذج إذا كانت له طلبات سابقة." />
    </div>}
    <div className="tablewrap"><table><thead><tr><th>النموذج</th><th>النوع</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
      <tbody>{query.data?.map(form => <tr key={form.id}><td>{form.title}</td><td>{formKinds[form.kind]}</td><td>{form.open ? 'مفتوح وفق الجدول' : 'مغلق'}</td>
        <td><div className="actions"><AdmissionLink route="admin-form-builder" id={form.id}>تعديل</AdmissionLink><button className="btn outline" onClick={() => { remove.reset(); setRemoving(form.id); }}>حذف</button></div>
          <details><summary>رابط التقديم</summary><ShareForm id={form.id} open={form.open} /></details></td>
      </tr>)}</tbody></table></div>
  </>;
}

function Applications() {
  const [filter, setFilter] = useState({ q: '', status: '' });
  const query = useAdmissionQuery('manage/applications?' + new URLSearchParams(filter));
  function exportResults() {
    const rows = [['رقم الطلب', 'النموذج', 'الحالة', 'تاريخ التقديم'], ...query.data.items.map(item => [
      item.id, item.title, statuses[item.status], item.createdAt,
    ])];
    const csv = rows.map(row => row.map(cell => {
      const safe = /^[\s]*[=+@-]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
      return '"' + safe.replaceAll('"', '""') + '"';
    }).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'school-admissions.csv';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <>
    <div className="section-title"><h1>طلبات الالتحاق</h1><button className="btn outline" disabled={!query.data?.items.length} onClick={exportResults}>تصدير النتائج</button></div>
    <div className="stats">{Object.entries(statuses).map(([status, name]) => <div className="stat" key={status}><strong>{query.data?.counts[status] ?? '—'}</strong><span>{name}</span></div>)}</div>
    <div className="searchbar">
      <input type="search" aria-label="بحث" placeholder="اسم النموذج أو رقم الطلب" maxLength={160} value={filter.q} onChange={event => setFilter(previous => ({ ...previous, q: event.target.value }))} />
      <select aria-label="حالة الطلب" value={filter.status} onChange={event => setFilter(previous => ({ ...previous, status: event.target.value }))}>
        <option value="">كل الحالات</option>{Object.entries(statuses).map(([id, description]) => <option key={id} value={id}>{description}</option>)}
      </select>
    </div>
    <Status query={query} />
    <div className="tablewrap"><table><thead><tr><th>النموذج</th><th>التاريخ</th><th>الحالة</th><th>الإجراء</th></tr></thead>
      <tbody>{query.data?.items.map(item => <tr key={item.id}><td>{item.title}</td><td>{new Date(item.createdAt).toLocaleDateString('ar')}</td><td>{statuses[item.status]}</td>
        <td><AdmissionLink route="admin-application" id={item.id}>مراجعة</AdmissionLink></td>
      </tr>)}</tbody></table></div>
  </>;
}

function ReviewApplication({ id }) {
  const client = useQueryClient();
  const path = 'manage/applications/' + encodeURIComponent(id ?? '');
  const query = useAdmissionQuery(path, Boolean(id));
  const [selectedStatus, setSelectedStatus] = useState(null);
  const download = useMutation({
    mutationFn: async () => {
      const { data } = await api.get(endpoint + path + '/attachment', { responseType: 'blob' });
      const url = URL.createObjectURL(data);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'admission-document.pdf';
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
  const save = useMutation({
    mutationFn: data => api.patch(endpoint + path, data),
    onSuccess: () => client.invalidateQueries({ queryKey: ['school-admissions'] }),
  });
  if (!id) return <p>اختر طلبًا من قائمة الطلبات.</p>;
  if (!query.isSuccess) return <Status query={query} />;
  const item = query.data;
  const status = selectedStatus ?? item.status;
  return <div className="split">
    <div className="box"><h1>مراجعة طلب الالتحاق</h1><h3>{item.title}</h3>
      <dl>{item.answers.map((answer, index) => <div key={index}><dt><strong>{answer.label}</strong></dt><dd>{answer.value || '—'}</dd></div>)}</dl>
      {item.hasAttachment && <button className="btn outline" type="button" disabled={download.isPending} onClick={() => download.mutate()}>تنزيل المرفق الخاص</button>}
      <MutationError mutation={download} message="تعذّر تنزيل المرفق." />
    </div>
    <form className="box" onSubmit={event => {
      event.preventDefault();
      const values = new FormData(event.currentTarget);
      save.mutate({ status: values.get('status'), instruction: values.get('instruction'), internalNote: values.get('internalNote') });
    }}>
      <label className="field">الحالة<select name="status" value={status} onChange={event => setSelectedStatus(event.target.value)}>
        {Object.entries(statuses).map(([id, description]) => <option key={id} value={id}>{description}</option>)}
      </select></label>
      <label className="field">{status === 'ACCEPTED' ? 'ملاحظة القبول للمتقدّم (مطلوبة)' : 'ملاحظة تظهر للمتقدّم'}<textarea name="instruction" required={status === 'ACCEPTED'} maxLength={1000} defaultValue={item.instruction} /></label>
      <label className="field">ملاحظات الإدارة الخاصة<textarea name="internalNote" maxLength={2000} defaultValue={item.internalNote} /></label>
      <button className="btn" disabled={save.isPending}>حفظ الحالة</button>
      <MutationError mutation={save} message="تعذّر حفظ حالة الطلب." />
      {save.isSuccess && <p className="success" role="status">تم حفظ الحالة.</p>}
    </form>
  </div>;
}

export function AdmissionAdmin({ route }) {
  const [params] = useSearchParams();
  const id = params.get('id');
  if (route === 'admin-applications') return <Applications />;
  if (route === 'admin-application') return <ReviewApplication key={id} id={id} />;
  return <ManageForms id={id} editing={route === 'admin-form-builder'} />;
}
