import { contactHref } from './contactLinks';
import { useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const base = '/school-services/';
const adminRoutes = {
  'admin-support': ['support', 'الدعم والاستفسارات'],
  'admin-reviews': ['reviews', 'آراء الزوار'],
  'admin-certificates': ['certificates', 'الشهادات'],
  'admin-newsletter': ['newsletter', 'النشرة البريدية'],
};
export const isSchoolService = route => ['contact', 'support', 'reviews', 'verify', 'newsletter'].includes(route);
export const isSchoolServiceAdmin = route => Object.hasOwn(adminRoutes, route);

const statusNames = {
  OPEN: 'جديد', IN_PROGRESS: 'قيد المراجعة', RESOLVED: 'تمت المعالجة', CLOSED: 'مغلق',
  PENDING: 'بانتظار المراجعة', PUBLISHED: 'منشور', REJECTED: 'مرفوض',
};

function usePost(path) {
  return useMutation({ mutationFn: async body => (await api.post(base + path, body)).data });
}

function readForm(event) {
  event.preventDefault();
  return Object.fromEntries(new FormData(event.currentTarget));
}

function MutationStatus({ mutation, success }) {
  if (mutation.isError) return <p className="note" role="alert">
    {mutation.error?.response?.status === 429 ? 'بلغت الحد المسموح. أعد المحاولة لاحقًا.' : 'تعذّر إكمال العملية. تحقق من البيانات وحاول مرة أخرى.'}
  </p>;
  if (mutation.isSuccess && success) return <div className="note" role="status">{success(mutation.data)}</div>;
  return null;
}

function Field({ title, children }) {
  return <div className="field"><label>{title}{children}</label></div>;
}

function TicketForm({ route }) {
  const mutation = usePost(route);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  return <form onSubmit={event => {
    const input = readForm(event);
    mutation.mutate({
      requestId, contactName: input.contactName.trim(), contactPhone: input.contactPhone.trim() || undefined,
      contactEmail: input.contactEmail.trim() || undefined, subject: input.subject, description: input.description.trim(),
    }, { onSuccess: () => setRequestId(crypto.randomUUID()) });
  }}>
    <div className="formgrid">
      <Field title="الاسم"><input name="contactName" autoComplete="name" maxLength={120} required /></Field>
      <Field title="البريد الإلكتروني (اختياري)"><input name="contactEmail" type="email" autoComplete="email" maxLength={160} /></Field>
      <Field title="رقم الهاتف (اختياري)"><input name="contactPhone" type="tel" autoComplete="tel" maxLength={30} /></Field>
      <Field title="الموضوع"><select name="subject">
        {(route === 'contact' ? ['استفسار عام', 'حلقات التحفيظ', 'الدورات', 'التبرعات', 'اقتراح'] : ['الدخول', 'التطبيق', 'الموقع', 'أخرى']).map(option => <option key={option}>{option}</option>)}
      </select></Field>
      <Field title="التفاصيل"><textarea name="description" maxLength={2000} required /></Field>
    </div>
    <button type="submit" className="btn" disabled={mutation.isPending}>{route === 'contact' ? 'إرسال الرسالة' : 'إرسال البلاغ'}</button>
    <MutationStatus mutation={mutation} success={data => <>
      <p>{data.message}</p>
      {data.trackingId && <p>احتفظ برمز المتابعة الخاص بك <code dir="ltr">{data.trackingId}</code></p>}
    </>} />
  </form>;
}

function Tracking() {
  const mutation = usePost('support/status');
  return <form onSubmit={event => mutation.mutate({ token: readForm(event).token.trim() })}>
    <Field title="رمز المتابعة"><input name="token" maxLength={36} required dir="ltr" /></Field>
    <button className="btn" disabled={mutation.isPending}>استعلام</button>
    <MutationStatus mutation={mutation} success={data => <>
      <strong>{statusNames[data.status] ?? data.status}</strong>
      {(data.messages ?? []).map((message, index) => <p key={index}>{message.body}</p>)}
    </>} />
  </form>;
}

function Verify() {
  const [params] = useSearchParams();
  const mutation = usePost('verify');
  return <div className="box">
    <form onSubmit={event => mutation.mutate({ token: readForm(event).token.trim() })}>
      <Field title="رمز التحقق"><input name="token" defaultValue={params.get('token') ?? ''} maxLength={36} required dir="ltr" /></Field>
      <button className="btn" disabled={mutation.isPending}>التحقق من الشهادة</button>
    </form>
    <MutationStatus mutation={mutation} success={data => data.status === 'VALID'
      ? 'شهادة صالحة · ' + new Date(data.issuedAt).toLocaleDateString('ar')
      : data.status === 'REVOKED' ? 'أُلغي التحقق العام لهذه الشهادة.' : 'لم يتم العثور على شهادة بهذا الرمز.'} />
  </div>;
}

function useNewsletterStatus() {
  return useQuery({ queryKey: ['school-newsletter-status'], queryFn: async ({ signal }) =>
    (await api.get(base + 'newsletter/status', { signal })).data });
}

function Newsletter({ allowSignup }) {
  const availability = useNewsletterStatus();
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.hash.slice(1));
  const mutation = usePost('newsletter');
  const stop = usePost('newsletter/unsubscribe');
  const confirm = usePost('newsletter/confirm');
  const action = params.has('confirm') ? 'confirm' : params.has('unsubscribe') ? 'unsubscribe' : null;
  const token = action ? params.get(action) : null;
  return <div className="box">
    {token && <button type="button" className="btn" onClick={() => {
      const target = action === 'confirm' ? confirm : stop;
      target.mutate({ token }, { onSuccess: () => navigate(location.pathname + location.search, { replace: true }) });
    }}>{action === 'confirm' ? 'تأكيد الاشتراك' : 'تأكيد إلغاء الاشتراك'}</button>}
    <MutationStatus mutation={confirm} success={() => 'تم تأكيد الاشتراك.'} />
    {allowSignup && availability.data?.enabled ? <form onSubmit={event => {
      const input = readForm(event);
      mutation.mutate({ email: input.email, consent: input.consent === 'on' });
    }}>
      <Field title="البريد الإلكتروني"><input name="email" type="email" maxLength={160} required /></Field>
      <label className="check"><input name="consent" type="checkbox" required /> أوافق على الاشتراك في النشرة البريدية</label>
      <button className="btn" disabled={mutation.isPending}>اشتراك</button>
      <MutationStatus mutation={mutation} success={() => 'إذا كان عنوانك مؤهلًا، ستصلك رسالة لتأكيد الاشتراك.'} />
    </form> : <p role="status">الاشتراك في النشرة غير متاح حاليًا.</p>}
    <div className="divider" />
    <form onSubmit={event => stop.mutate({ token: readForm(event).token.trim() })}>
      <Field title="رمز إلغاء الاشتراك"><input name="token" maxLength={36} required dir="ltr" /></Field>
      <button className="btn outline" disabled={stop.isPending}>إلغاء الاشتراك</button>
      <MutationStatus mutation={stop} success={() => 'تمت معالجة طلب إلغاء الاشتراك.'} />
    </form>
  </div>;
}

function NewsletterCampaigns() {
  const availability = useNewsletterStatus();
  const client = useQueryClient();
  const key = ['school-newsletter-campaigns'];
  const path = base + 'admin/newsletter-campaigns';
  const list = useQuery({ queryKey: key, meta: { persistOffline: false }, queryFn: async () => (await api.get(path)).data });
  const create = useMutation({ mutationFn: values => api.post(path, values), onSuccess: () => client.invalidateQueries({ queryKey: key }) });
  const dispatch = useMutation({ mutationFn: async id => (await api.post(path + '/' + id + '/send')).data });
  return <div className="box">
    <h2>رسائل النشرة</h2>
    <form onSubmit={event => create.mutate(readForm(event))}>
      <Field title="عنوان الرسالة"><input name="subject" required maxLength={160} /></Field>
      <Field title="نص الرسالة"><textarea name="body" required maxLength={15000} /></Field>
      <button className="btn" disabled={create.isPending}>حفظ الرسالة</button>
    </form>
    <MutationStatus mutation={create} success={() => 'حُفظت الرسالة.'} />
    {list.isError && <p role="alert">تعذّر تحميل الرسائل.</p>}
    {list.data?.map(item => <div className="item" key={item.id}>
      <strong>{item.subject}</strong>
      <button className="btn small outline" disabled={dispatch.isPending || !availability.data?.enabled} onClick={() => {
        if (window.confirm('إرسال الدفعة التالية إلى المشتركين المؤكدين؟')) dispatch.mutate(item.id);
      }}>إرسال الدفعة التالية</button>
    </div>)}
    <MutationStatus mutation={dispatch} success={result => 'أُرسل ' + result.sent + '، وتعذّر إرسال ' + result.failed + '.'} />
  </div>;
}

function ContactInformation() {
  const settings = useQuery({
    queryKey: ['school-contact-information'],
    queryFn: async ({ signal }) => (await api.get('/settings/public', { signal })).data,
  });
  return <>
    <h3>معلومات التواصل</h3>
    {settings.isError && <p role="alert">تعذّر تحميل معلومات التواصل.</p>}
    {settings.data && <dl>
      {[[ 'address', 'العنوان', settings.data.address ], [ 'phone', 'الهاتف', settings.data.phone ], [ 'email', 'البريد الإلكتروني', settings.data.email ]]
        .filter(([, , value]) => value).map(([kind, label, value]) => {
          const href = contactHref(kind, value);
          return <div key={kind}><dt>{label}</dt><dd>{href ? <a className="link" href={href}>{value}</a> : value}</dd></div>;
        })}
    </dl>}
    <Link to="/website/support" className="link">الدعم الفني ←</Link>
  </>;
}

function usePublishedReviews() {
  return useQuery({ queryKey: ['school-reviews'], queryFn: async ({ signal }) => (await api.get(base + 'reviews', { signal })).data });
}

function ReviewQuotes({ items, report }) {
  return <div className="grid">
    {items.map(item => <article key={item.id} className="box">
      <div className="quote" aria-hidden="true">“</div>
      <div className="stars" aria-label={'التقييم ' + item.rating + ' من 5'}>{'★'.repeat(item.rating)}</div>
      <p style={{ margin: '10px 0 18px' }}>{item.body}</p>
      <strong>{item.displayName}</strong>
      {report && <div className="actions"><button className="btn small outline" disabled={report.isPending} onClick={() => report.mutate(item.id)}>إبلاغ</button></div>}
    </article>)}
  </div>;
}

export function SchoolReviewsPreview() {
  const list = usePublishedReviews();
  if (list.isSuccess && (!Array.isArray(list.data) || !list.data.length)) return <span data-empty-school-section hidden />;
  return <ReviewQuotes items={(Array.isArray(list.data) ? list.data : []).slice(0, 3)} />;
}

function Reviews() {
  const list = usePublishedReviews();
  const mutation = usePost('reviews');
  const report = useMutation({ mutationFn: id => api.post(base + 'reviews/' + id + '/report') });
  return <>
    {list.isError && <p role="alert">تعذّر تحميل الآراء.</p>}
    {!list.isPending && !list.isError && !list.data.length && <p>لا توجد آراء منشورة حاليًا.</p>}
    <ReviewQuotes items={list.data ?? []} report={report} />
    <MutationStatus mutation={report} success={() => 'وصل البلاغ إلى الإدارة.'} />
    <div className="box">
      <h2>شاركنا رأيك</h2>
      <form onSubmit={event => {
        const input = readForm(event);
        mutation.mutate({ displayName: input.displayName.trim(), body: input.body.trim(), rating: Number(input.rating) });
      }}>
        <Field title="اسم العرض"><input name="displayName" maxLength={80} required /></Field>
        <Field title="التقييم"><select name="rating" defaultValue="5">{[5, 4, 3, 2, 1].map(value => <option key={value}>{value}</option>)}</select></Field>
        <Field title="رأيك"><textarea name="body" maxLength={2000} required /></Field>
        <button className="btn" disabled={mutation.isPending}>إرسال الرأي للمراجعة</button>
      </form>
      <MutationStatus mutation={mutation} success={() => 'تم استلام رأيك للمراجعة قبل النشر.'} />
    </div>
  </>;
}

export function SchoolService({ route }) {
  const { hash } = useLocation();
  const unsubscribe = new URLSearchParams(hash.slice(1)).has('unsubscribe');
  const title = { contact: 'كيف يمكننا مساعدتك؟', support: 'الدعم الفني', reviews: 'آراء الزوار', verify: 'التحقق من الشهادة', newsletter: 'النشرة البريدية' }[route];
  return <section className="section"><div className="wrap">
    <div className="section-title"><h2>{title}</h2></div>
    {route === 'reviews' && <Reviews />}
    {route === 'verify' && <Verify />}
    {route === 'newsletter' && <Newsletter allowSignup={false} />}
    {(route === 'support' || route === 'contact') && <div className="split">
      <div className="box"><h3>{route === 'support' ? 'إرسال بلاغ' : 'أرسل رسالة'}</h3><TicketForm route={route} /></div>
      {route === 'support' ? <div className="box"><h3>متابعة التذكرة</h3><Tracking /></div>
        : <div className="box"><ContactInformation /></div>}
    </div>}
    {route === 'contact' && unsubscribe && <Newsletter allowSignup={false} />}
  </div></section>;
}

function TicketAdmin({ id, refresh }) {
  const list = useQuery({ queryKey: ['school-service-ticket', id], meta: { persistOffline: false }, queryFn: async () => (await api.get(base + 'admin/support/' + id)).data });
  const reply = usePost('admin/support/' + id + '/reply');
  const update = useMutation({ mutationFn: status => api.patch(base + 'admin/support/' + id, { status }), onSuccess: refresh });
  if (list.isPending) return <p role="status">جارٍ تحميل التذكرة…</p>;
  if (list.isError) return <p role="alert">تعذّر تحميل التذكرة.</p>;
  const ticket = list.data;
  return <article className="box">
    <h2>{ticket.subject}</h2><p>{ticket.description}</p>
    <p>{ticket.contactName} · {ticket.contactEmail || ticket.contactPhone}</p>
    {ticket.messages?.map(message => <p key={message.id}>{message.body}</p>)}
    <form onSubmit={event => {
      const form = event.currentTarget;
      reply.mutate({ body: readForm(event).body.trim() }, { onSuccess: () => { form.reset(); refresh(); } });
    }}>
      <Field title="الرد"><textarea name="body" maxLength={4000} required /></Field>
      <button className="btn" disabled={reply.isPending}>إرسال الرد</button>
    </form>
    <Field title="الحالة"><select value={ticket.status} disabled={update.isPending} onChange={event => update.mutate(event.target.value)}>
      {['OPEN', 'IN_PROGRESS', 'RESOLVED', 'CLOSED'].map(status => <option value={status} key={status}>{statusNames[status]}</option>)}
    </select></Field>
    <MutationStatus mutation={reply} />
    <MutationStatus mutation={update} />
  </article>;
}

export function SchoolServiceAdmin({ route }) {
  const [type, title] = adminRoutes[route];
  const [query, setQuery] = useState('');
  const [activeTicket, setActiveTicket] = useState('');
  const client = useQueryClient();
  const endpoint = base + 'admin/' + type;
  const list = useQuery({ queryKey: ['school-service-admin', type], meta: { persistOffline: false }, queryFn: async () => (await api.get(endpoint)).data });
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['school-service-admin', type] });
    void client.invalidateQueries({ queryKey: ['school-reviews'] });
    void client.invalidateQueries({ queryKey: ['school-service-ticket'] });
  };
  const action = useMutation({ mutationFn: ({ id, method, data }) => api.request({ url: endpoint + '/' + id, method, data }), onSuccess: refresh });
  const results = (list.data ?? []).filter(item => [item.title, item.subject, item.email, item.displayName, item.body].some(value => value?.toLowerCase().includes(query.trim().toLowerCase())));
  return <>
    <div className="section-title">
      <h1>{title}</h1>
      {type === 'certificates' && <Link className="btn" to="/certificates-admin">إصدار شهادة وإدارة القوالب</Link>}
    </div>
    {type === 'newsletter' && <NewsletterCampaigns />}
    <div className="searchbar"><input placeholder="بحث" aria-label="بحث" value={query} onChange={event => setQuery(event.target.value)} /></div>
    {list.isPending && <p role="status">جارٍ التحميل…</p>}
    {list.isError && <p role="alert">تعذّر تحميل السجلات.</p>}
    {!list.isPending && !list.isError && !results.length && <p>لا توجد سجلات.</p>}
    <MutationStatus mutation={action} />
    {activeTicket && <TicketAdmin key={activeTicket} id={activeTicket} refresh={refresh} />}
    <div className="tablewrap"><table><thead><tr><th>العنوان</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
      <tbody>{results.map(item => <tr key={item.id}>
        <td>{item.title || item.subject || item.email || item.displayName}{type === 'reviews' && <p>{item.body} · {item.rating}/5 · البلاغات {item.reports}</p>}</td>
        <td>{statusNames[item.status] || (type === 'newsletter' ? (item.unsubscribedAt ? 'غير مشترك' : item.confirmedAt ? 'مشترك مؤكد' : 'بانتظار التأكيد') : (item.publicVerificationRevokedAt ? 'ملغى' : item.publicVerificationId ? 'قابل للتحقق' : 'لم يُفعّل'))}</td>
        <td><div className="actions">
          {type === 'support' && <button className="btn small outline" onClick={() => setActiveTicket(item.id)}>فتح التذكرة</button>}
          {type === 'reviews' && ['PUBLISHED', 'REJECTED', 'PENDING'].filter(status => status !== item.status).map(status =>
            <button className="btn small outline" key={status} disabled={action.isPending} onClick={() => action.mutate({ id: item.id, method: 'PATCH', data: { status } })}>{statusNames[status]}</button>)}
          {type === 'reviews' && <button className="btn small outline" disabled={action.isPending} onClick={() => { if (window.confirm('حذف الرأي؟')) action.mutate({ id: item.id, method: 'DELETE' }); }}>حذف</button>}
          {type === 'newsletter' && !item.unsubscribedAt && <button className="btn small outline" disabled={action.isPending} onClick={() => action.mutate({ id: item.id, method: 'DELETE' })}>إلغاء الاشتراك</button>}
          {type === 'certificates' && (!item.publicVerificationId || item.publicVerificationRevokedAt
            ? <button className="btn small outline" disabled={action.isPending} onClick={() => action.mutate({ id: item.id, method: 'POST' })}>إتاحة التحقق</button>
            : <><Link className="btn small outline" to={'/website/verify?token=' + item.publicVerificationId}>صفحة التحقق</Link>
              <button className="btn small outline" disabled={action.isPending} onClick={() => action.mutate({ id: item.id, method: 'DELETE' })}>إلغاء التحقق</button></>)}
        </div></td>
      </tr>)}</tbody>
    </table></div>
  </>;
}
