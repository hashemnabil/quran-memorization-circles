import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '@/lib/api';
import { schoolPath } from './routes';
import { schoolMediaUrl } from './SchoolMedia';
import { DonationReceipt, DonationReviews } from './SchoolDonations';

const collections = {
  news: { kind: 'NEWS', detail: 'news-detail', title: 'المركز الإعلامي', admin: 'admin-news', adminTitle: 'المحتوى الإعلامي', placeholder: 'ابحث في الأخبار' },
  events: { kind: 'EVENT', detail: 'events', title: 'الفعاليات القادمة', admin: 'admin-events', adminTitle: 'تقويم الفعاليات', placeholder: 'ابحث في الفعاليات' },
  gallery: { kind: 'ALBUM', detail: 'album-detail', title: 'الألبومات', admin: 'admin-media', adminTitle: 'مكتبة الوسائط', placeholder: 'ابحث في الألبومات' },
  library: { kind: 'RESOURCE', detail: 'resource-detail', title: 'المواد التعليمية', admin: 'admin-kids', adminTitle: 'عالم الطفل والمكتبة', placeholder: 'ابحث عن مادة' },
  programs: { kind: 'PROGRAM', detail: 'program-detail', title: 'البرامج والحلقات', admin: 'admin-programs', adminTitle: 'البرامج والحلقات', placeholder: 'ابحث في البرامج' },
  staff: { kind: 'STAFF', detail: 'staff-detail', title: 'تخصصات الكادر', admin: 'admin-staff', adminTitle: 'تخصصات الكادر التعليمي', placeholder: 'ابحث عن تخصص' },
  achievements: { kind: 'ACHIEVEMENT', detail: 'story-detail', title: 'الإنجازات وسجل الشرف', admin: 'admin-achievements', adminTitle: 'الإنجازات', placeholder: 'ابحث في الإنجازات' },
  kids: { kind: 'GAME', detail: 'game', title: 'عالم الطفل', admin: 'admin-kids', adminTitle: 'عالم الطفل والمكتبة', placeholder: 'ابحث في الأنشطة' },
  donate: { kind: 'CAMPAIGN', detail: 'campaign-detail', title: 'حملات الدعم', admin: 'admin-donations', adminTitle: 'حملات الدعم', placeholder: 'ابحث في الحملات' },
  about: { kind: 'PROFILE', detail: 'about', title: 'عن المدرسة', admin: 'admin-profile', adminTitle: 'تعريف المدرسة والتواصل', placeholder: 'ابحث في بيانات المدرسة' },
  privacy: { kind: 'PRIVACY', detail: 'privacy', title: 'سياسة الخصوصية', admin: 'admin-pages', adminTitle: 'سياسة الخصوصية', placeholder: 'ابحث في الوثائق' },
};

const adminOnly = {
  'admin-payment': { kind: 'PAYMENT', adminTitle: 'طرق الدفع', placeholder: 'ابحث في طرق الدفع' },
  'admin-stats': { kind: 'STAT', adminTitle: 'إحصائيات المدرسة', placeholder: 'ابحث في الإحصائيات' },
};

export const publicCollection = route =>
  collections[route] ?? Object.values(collections).find(item => item.detail === route);
export const adminCollection = route => adminOnly[route] ?? Object.values(collections).find(item => item.admin === route);

function useContentList(collection, admin) {
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const endpoint = admin ? 'manage' : 'published';
  const response = useQuery({
    queryKey: ['school-content', endpoint, collection.kind, query, category],
    meta: { persistOffline: !admin },
    queryFn: async ({ signal }) => (await api.get('/school-content/' + endpoint, {
      signal, params: { kind: collection.kind, q: query || undefined, category: category || undefined },
    })).data,
  });
  return { ...response, query, setQuery, category, setCategory };
}

function ContentSearch({ list, placeholder }) {
  return <div className="searchbar">
    <input type="search" aria-label="بحث" placeholder={placeholder} value={list.query} maxLength={160} onChange={event => list.setQuery(event.target.value)} />
    <select aria-label="تصفية" value={list.category} onChange={event => list.setCategory(event.target.value)}>
      <option value="">جميع التصنيفات</option>
      {(list.data?.categories ?? []).map(category => <option key={category}>{category}</option>)}
    </select>
  </div>;
}

function Status({ query }) {
  if (query.isPending) return <p role="status">جارٍ تحميل المحتوى…</p>;
  if (query.isError) return <p role="alert">تعذّر تحميل المحتوى.</p>;
  if (!query.data?.items?.length) return <p>لا توجد نتائج.</p>;
  return null;
}

function ContentPhoto({ url, large = false }) {
  const [failedUrl, setFailedUrl] = useState(null);
  if (!url || failedUrl === url) return <div className={large ? 'photo p1 bigphoto' : 'photo p1'} role="img" aria-label="صورة توضيحية" />;
  return <img src={schoolMediaUrl(url)} alt="" className={large ? 'photo bigphoto' : 'photo'} loading="lazy" onError={() => setFailedUrl(url)} style={{ display: 'block', width: '100%', objectFit: 'cover' }} />;
}

function StaffIllustration({ large = false }) {
  return <div className={'photo staff-illustration' + (large ? ' bigphoto' : '')} aria-hidden="true">
    <span className="ico"><svg className="lucide" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 7v14M3 18V5a2 2 0 0 1 2-2h2a5 5 0 0 1 5 5 5 5 0 0 1 5-5h2a2 2 0 0 1 2 2v13a1 1 0 0 1-1 1h-3a5 5 0 0 0-5 2 5 5 0 0 0-5-2H4a1 1 0 0 1-1-1Z" />
    </svg></span>
  </div>;
}

function SchoolGame({ questions }) {
  const [round, setRound] = useState(0);
  const [answer, setAnswer] = useState(null);
  const [score, setScore] = useState(0);
  const question = questions[round];
  if (!question) return <div className="box">
    <p role="status">نتيجتك {score} من {questions.length}</p>
    <button className="btn outline" onClick={() => { setRound(0); setAnswer(null); setScore(0); }}>إعادة المحاولة</button>
  </div>;
  return <section className="box">
    <h3>{question.prompt}</h3>
    <div className="quiz">
      {question.choices.map((choice, index) => <button key={index} disabled={answer !== null} onClick={() => {
        setAnswer(index);
        if (index === question.correct) setScore(value => value + 1);
      }}>{choice}</button>)}
    </div>
    {answer !== null && <>
      <p role="status">{answer === question.correct ? 'أحسنت!' : 'الإجابة الصحيحة: ' + question.choices[question.correct]}</p>
      <button className="btn" onClick={() => { setRound(value => value + 1); setAnswer(null); }}>التالي</button>
    </>}
  </section>;
}

function ContentDetail({ id, collection }) {
  const [activePhoto, setActivePhoto] = useState(null);
  const result = useQuery({
    queryKey: ['school-content', 'detail', id],
    queryFn: async ({ signal }) => (await api.get('/school-content/published/' + encodeURIComponent(id), { signal })).data,
    retry: false,
  });
  if (result.isPending) return <p role="status">جارٍ تحميل المحتوى…</p>;
  if (result.isError || result.data.kind !== collection.kind) return <p>المحتوى غير متاح.</p>;
  const item = result.data;
  return <>
    <div className="section-title"><h2>{item.title}</h2></div>
    <div className="split equal">
      {collection.kind === 'STAFF' ? <StaffIllustration large /> : <ContentPhoto url={item.imageUrl} large />}
      <article className="box">
        <span className="tag">{item.category}</span>
        <p>{item.summary}</p>
        {item.startsAt && <time dateTime={item.startsAt}>{new Date(item.startsAt).toLocaleDateString('ar')}</time>}
        <p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p>
        {collection.kind === 'PROGRAM' && <Link className="btn" to={
          item.resourceUrl?.startsWith('/website/apply-form?') ? item.resourceUrl : schoolPath('apply')
        }>طلب الالتحاق</Link>}
        {item.resourceUrl && !item.resourceUrl.startsWith('/website/') && <a className="btn outline" href={schoolMediaUrl(item.resourceUrl)} target="_blank" rel="noopener noreferrer">فتح الرابط</a>}
      </article>
    </div>
    {collection.kind === 'CAMPAIGN' && <DonationReceipt key={item.id} campaignId={item.id} />}
    {collection.kind === 'GAME' && !!item.questions?.length && <SchoolGame key={item.id} questions={item.questions} />}
    {!!item.images.length && <div className="gallery-grid">
      {item.images.map((url, index) => <button key={index} type="button" aria-label={'معاينة الصورة ' + (index + 1)} onClick={() => setActivePhoto(index)}><ContentPhoto url={url} /></button>)}
    </div>}
    {activePhoto !== null && <div role="dialog" aria-label="معاينة الصورة" className="box">
      <ContentPhoto url={item.images[activePhoto]} large />
      <div className="actions">
        <button className="btn outline" onClick={() => setActivePhoto((activePhoto + item.images.length - 1) % item.images.length)}>السابق</button>
        <button className="btn outline" onClick={() => setActivePhoto((activePhoto + 1) % item.images.length)}>التالي</button>
        <button className="btn outline" onClick={() => setActivePhoto(null)}>إغلاق</button>
      </div>
    </div>}
  </>;
}

function ContentGrid({ items, collection }) {
  return <div className="grid">
      {items.map(item => <article className="card" key={item.id}>
        {collection.kind === 'STAFF' ? <StaffIllustration /> : <ContentPhoto url={item.imageUrl} />}
        <div className="body">
          <span className="tag">{item.category}</span>
          <h3 style={{ marginTop: 6 }}>{item.title}</h3>
          <p>{item.summary}</p>
          <Link className="link" to={{ pathname: schoolPath(collection.detail), search: '?id=' + item.id }}>عرض التفاصيل ←</Link>
        </div>
      </article>)}
    </div>;
}

export function SchoolNewsPreview() {
  return <SchoolCollectionPreview route="news" />;
}

export function SchoolCollectionPreview({ route }) {
  if (route === 'stats' || route === 'stat') return <SupplementalContent kind="STAT" />;
  const collection = collections[route];
  return collection ? <CollectionPreview collection={collection} /> : null;
}

function CollectionPreview({ collection }) {
  const list = useContentList(collection, false);
  return <>
    <Status query={list} />
    <ContentGrid items={(list.data?.items ?? []).slice(0, 3)} collection={collection} />
  </>;
}

function PublicList({ collection }) {
  const list = useContentList(collection, false);
  return <>
    <div className="section-title"><h2>{collection.title}</h2></div>
    <ContentSearch list={list} placeholder={collection.placeholder} />
    <Status query={list} />
    <ContentGrid items={list.data?.items ?? []} collection={collection} />
    {collection.kind === 'NEWS' && <div className="actions" style={{ marginTop: 22 }}>
      <Link className="btn outline" to={schoolPath('events')}>تقويم الفعاليات</Link>
      <Link className="btn outline" to={schoolPath('gallery')}>معرض الوسائط</Link>
    </div>}
    {collection.kind === 'CAMPAIGN' && <SupplementalContent kind="PAYMENT" title="طرق المساهمة" />}
    {collection.kind === 'PROFILE' && <SupplementalContent kind="STAT" title="إحصائيات المدرسة" />}
  </>;
}

function SupplementalContent({ kind, title }) {
  const list = useContentList({ kind }, false);
  if (!list.data?.items?.length) return null;
  return <section>
    {title && <div className="section-title"><h2>{title}</h2></div>}
    <div className="grid">{list.data.items.map(item => <article className="box" key={item.id}>
      <h3>{item.title}</h3>
      {Number.isFinite(item.statisticValue) && <strong>{new Intl.NumberFormat('ar').format(item.statisticValue)}</strong>}
      <p>{item.summary}</p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p>
      {item.resourceUrl && <a className="link" href={schoolMediaUrl(item.resourceUrl)} target="_blank" rel="noopener noreferrer">فتح الرابط</a>}
    </article>)}</div>
  </section>;
}

export function PublicManagedContent({ route, collection }) {
  const [params] = useSearchParams();
  const id = params.get('id');
  return <section className="section"><div className="wrap">
    {route === 'privacy' ? <PrivacyPolicy collection={collection} />
      : id ? <ContentDetail key={id} collection={collection} id={id} />
      : route === collection.detail && collections[route] !== collection ? <p>اختر مادة من القائمة.</p> : <PublicList collection={collection} />}
  </div></section>;
}

function PrivacyPolicy({ collection }) {
  const list = useContentList(collection, false);
  const policy = list.data?.items?.[0];
  if (!policy) return <Status query={list} />;
  return <article className="box">
    <h2>{policy.title}</h2><p>{policy.summary}</p>
    <p style={{ whiteSpace: 'pre-wrap' }}>{policy.body}</p>
  </article>;
}

function ContentEditor({ item, kind, pending, save, close }) {
  const [questions, setQuestions] = useState(item.questions ?? []);
  const changeQuestion = (index, next) => setQuestions(previous =>
    previous.map((question, position) => index === position ? { ...question, ...next } : question));
  function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const time = form.get('startsAt');
    save({
      id: item.id,
      payload: {
        kind, title: form.get('title'), summary: form.get('summary'), category: form.get('category'),
        ...(kind === 'STAT' && { statisticSource: form.get('statisticSource') || null }),
        body: form.get('body'), imageUrl: form.get('imageUrl') || null,
        resourceUrl: form.get('resourceUrl') || null,
        images: (form.get('images') || '').split('\n').map(line => line.trim()).filter(Boolean),
        startsAt: time ? new Date(time).toISOString() : null,
        published: form.has('published'),
        ...(kind === 'GAME' && { questions }),
      },
    });
  }

  const date = item.startsAt ? new Date(item.startsAt) : null;
  const localTime = date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16) : '';
  return <form className="box" onSubmit={submit}>
    <div className="formgrid">
      <label>العنوان<input name="title" required maxLength={160} defaultValue={item.title} /></label>
      <label>التصنيف<input name="category" required maxLength={80} defaultValue={item.category} /></label>
      {kind === 'STAT' && <label>مصدر الرقم<select name="statisticSource" defaultValue={item.statisticSource ?? ''}>
        <option value="">إحصائية يدوية</option>
        <option value="students">الطلاب النشطون المعتمدون</option>
        <option value="teachers">المحفظون النشطون</option>
        <option value="circles">الحلقات النشطة</option>
        <option value="attendance">سجلات الحضور والتأخر</option>
        <option value="achievements">الإنجازات المنشورة</option>
        <option value="applications">عدد طلبات الالتحاق</option>
      </select></label>}
      {kind !== 'STAFF' && <label>رابط الصورة<input type="text" inputMode="url" name="imageUrl" maxLength={2048} defaultValue={item.imageUrl ?? ''} /></label>}
      {kind !== 'STAFF' && <label>رابط الملف أو التسجيل<input type="text" inputMode="url" name="resourceUrl" maxLength={2048} defaultValue={item.resourceUrl ?? ''} /></label>}
      {kind === 'EVENT' && <label>موعد الفعالية<input type="datetime-local" required name="startsAt" defaultValue={localTime} /></label>}
    </div>
    <label>الملخص<textarea name="summary" required maxLength={500} defaultValue={item.summary} /></label>
    <label>المحتوى<textarea name="body" maxLength={12000} defaultValue={item.body} /></label>
    {kind === 'GAME' && <section>
      <h3>الأسئلة والخيارات</h3>
      {questions.map((question, index) => <fieldset className="box" key={index}>
        <legend>السؤال {index + 1}</legend>
        <label>نص السؤال<input required maxLength={300} value={question.prompt} onChange={event => changeQuestion(index, { prompt: event.target.value })} /></label>
        {question.choices.map((choice, option) => <label key={option}>الخيار {option + 1}
          <input required maxLength={200} value={choice} onChange={event => changeQuestion(index, {
            choices: question.choices.map((value, position) => option === position ? event.target.value : value),
          })} />
        </label>)}
        <label>الإجابة الصحيحة<select value={question.correct} onChange={event => changeQuestion(index, { correct: Number(event.target.value) })}>
          <option value={0}>الخيار الأول</option><option value={1}>الخيار الثاني</option><option value={2}>الخيار الثالث</option>
        </select></label>
        <button className="btn outline" type="button" onClick={() => setQuestions(previous => previous.filter((_, position) => position !== index))}>إزالة السؤال</button>
      </fieldset>)}
      <button className="btn outline" type="button" disabled={questions.length >= 30} onClick={() =>
        setQuestions(previous => [...previous, { prompt: '', choices: ['', '', ''], correct: 0 }])}>إضافة سؤال</button>
    </section>}
    {kind !== 'EVENT' && kind !== 'STAFF' && <label>روابط الصور، كل رابط في سطر<textarea name="images" defaultValue={item.images?.join('\n')} /></label>}
    <label className="check"><input type="checkbox" name="published" defaultChecked={item.published} /> نشر على الموقع</label>
    <div className="actions">
      <button className="btn" type="submit" disabled={pending}>حفظ</button>
      <button className="btn outline" type="button" onClick={close}>إلغاء</button>
    </div>
  </form>;
}

export function ContentManagement({ collection }) {
  const [active, setActive] = useState(collection.kind);
  if (collection.admin === 'admin-kids') return <>
    <div className="actions" aria-label="أقسام المحتوى">
      {[collections.library, collections.kids].map(section => <button key={section.kind} type="button"
        className={section.kind === active ? 'btn' : 'btn outline'} aria-pressed={section.kind === active}
        onClick={() => setActive(section.kind)}>{section.title}</button>)}
    </div>
    <ContentManager key={active} collection={active === 'GAME' ? collections.kids : collections.library} />
  </>;
  return <>
    <ContentManager key={collection.kind} collection={collection} />
    {collection.kind === 'CAMPAIGN' && <DonationReviews />}
  </>;
}

function ContentManager({ collection }) {
  const queryClient = useQueryClient();
  const list = useContentList(collection, true);
  const [item, setItem] = useState(null);
  const [removing, setRemoving] = useState(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['school-content'] });
  const endpoint = '/school-content/manage';
  const save = useMutation({
    mutationFn: ({ id, payload }) => id ? api.patch(endpoint + '/' + id, payload) : api.post(endpoint, payload),
    onSuccess: async () => { setItem(null); await refresh(); },
  });
  const remove = useMutation({
    mutationFn: id => api.delete(endpoint + '/' + id),
    onSuccess: async () => { setRemoving(null); await refresh(); },
  });
  return <>
    <div className="section-title">
      <h1>{collection.adminTitle}</h1>
      <button className="btn" onClick={() => { save.reset(); setItem({}); }}>إضافة</button>
    </div>
    <ContentSearch list={list} placeholder={collection.placeholder} />
    {(save.isError || remove.isError) && <p role="alert">تعذّر حفظ التغيير. تحقق من الحقول والصلاحيات.</p>}
    {item && <ContentEditor key={item.id ?? 'new'} item={item} kind={collection.kind} save={save.mutate} pending={save.isPending} close={() => setItem(null)} />}
    {removing && <div className="box" role="alertdialog" aria-label="تأكيد حذف المحتوى">
      <p>هل تريد حذف «{removing.title}»؟</p>
      <button className="btn" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>تأكيد الحذف</button>{' '}
      <button className="btn outline" onClick={() => setRemoving(null)}>إلغاء</button>
    </div>}
    <Status query={list} />
    <div className="tablewrap"><table>
      <thead><tr><th>العنوان</th><th>التصنيف</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
      <tbody>{(list.data?.items ?? []).map(row => <tr key={row.id}>
        <td>{row.title}</td><td>{row.category}</td><td>{row.published ? 'منشور' : 'مسودة'}</td>
        <td><div className="actions">
          <button className="btn small outline" onClick={() => { save.reset(); setItem(row); }}>تعديل</button>
          <button className="btn small outline" onClick={() => { remove.reset(); setRemoving(row); }}>حذف</button>
        </div></td>
      </tr>)}</tbody>
    </table></div>
  </>;
}
