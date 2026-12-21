import { useEffect, useRef, useState } from 'react';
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
    queryKey: ['school-content', endpoint, collection.kind, query, category, collection.section],
    meta: { persistOffline: !admin },
    queryFn: async ({ signal }) => (await api.get('/school-content/' + endpoint, {
      signal, params: { kind: collection.kind, q: query || undefined, category: category || undefined, section: collection.section },
    })).data,
  });
  return { ...response, query, setQuery, category, setCategory, section: collection.section };
}

function ContentSearch({ list, placeholder }) {
  return <div className="searchbar">
    <input type="search" aria-label="بحث" placeholder={placeholder} value={list.query} maxLength={160} onChange={event => list.setQuery(event.target.value)} />
    {!list.section && <select aria-label="تصفية" value={list.category} onChange={event => list.setCategory(event.target.value)}>
      <option value="">جميع التصنيفات</option>
      {(list.data?.categories ?? []).map(category => <option key={category}>{category}</option>)}
    </select>}
  </div>;
}

function Status({ query }) {
  if (query.isPending) return <div className="school-skeleton" role="status" aria-label="جارٍ تحميل المحتوى…"><i /><i /><i /></div>;
  if (query.isError) return <p role="alert">تعذّر تحميل المحتوى.</p>;
  if (!query.data?.items?.length) return <p>لا توجد نتائج.</p>;
  return null;
}

function ContentPhoto({ url, large = false }) {
  const [failedUrl, setFailedUrl] = useState(null);
  if (!url || failedUrl === url) return null;
  return <img src={schoolMediaUrl(url, !large)} alt="" className={large ? 'photo bigphoto' : 'photo'} loading={large ? 'eager' : 'lazy'} decoding="async" onError={() => setFailedUrl(url)} style={{ display: 'block', width: '100%', objectFit: 'cover' }} />;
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
        <ContentLabel item={item} />
        <p>{item.summary}</p>
        {item.startsAt && <time dateTime={item.startsAt}>{new Date(item.startsAt).toLocaleDateString('ar')}</time>}
        {collection.kind !== 'STAFF' && <p style={{ whiteSpace: 'pre-wrap' }}>{item.body}</p>}
        {collection.kind === 'PROGRAM' && <Link className="btn" to={
          item.resourceUrl?.startsWith('/website/apply-form?') ? item.resourceUrl : schoolPath('apply')
        }>طلب الالتحاق</Link>}
        {item.resourceMime === 'video/mp4' && <video className="cms-video" controls preload="metadata" src={schoolMediaUrl(item.resourceUrl)} />}
        {item.resourceUrl && !item.resourceUrl.startsWith('/website/') && <a className="btn outline" href={schoolMediaUrl(item.resourceUrl)} target="_blank" rel="noopener noreferrer">فتح الملف أو الرابط</a>}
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

function ContentLabel({ item }) {
  if (item.kind === 'STAFF') return Number.isInteger(item.questions?.staffCount)
    ? <span className="tag">العدد: {item.questions.staffCount.toLocaleString('ar-u-nu-arab')}</span> : null;
  return item.category.startsWith('section:') ? null : <span className="tag">{item.category}</span>;
}

function ContentGrid({ items, collection }) {
  return <div className="grid">
      {items.map(item => <article className="card" key={item.id}>
        {collection.kind === 'STAFF' ? <StaffIllustration /> : <ContentPhoto url={item.imageUrl} />}
        <div className="body">
          <ContentLabel item={item} />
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

export function PublishedContentSection({ section }) {
  const collection = { ...collections.news, section: section.id };
  const results = useContentList(collection, false);
  if (!results.data?.items?.length) return null;
  return <section className="wrap school-content-section">
    <div className="section-title"><div><h2>{section.title}</h2>{section.description && <p>{section.description}</p>}</div></div>
    <ContentGrid items={results.data.items} collection={collection} />
  </section>;
}

export function SchoolCollectionPreview({ route }) {
  if (route === 'stats' || route === 'stat') return <SupplementalContent kind="STAT" hideEmptySection />;
  const collection = collections[route];
  return collection ? <CollectionPreview collection={collection} /> : null;
}

function CollectionPreview({ collection }) {
  const list = useContentList(collection, false);
  if (list.isSuccess && !list.data?.items?.length) return <span data-empty-school-section hidden />;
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

const statisticFormat = new Intl.NumberFormat('ar');

function StatisticValue({ value }) {
  const element = useRef(null);
  const [display, setDisplay] = useState(value);
  useEffect(() => {
    setDisplay(value);
    if (!window.IntersectionObserver || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let frame;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      observer.disconnect();
      const start = performance.now();
      const animate = now => {
        const progress = Math.min(1, (now - start) / 750);
        setDisplay(progress === 1 ? value : Math.round(value * (1 - (1 - progress) ** 3)));
        if (progress < 1) frame = requestAnimationFrame(animate);
      };
      frame = requestAnimationFrame(animate);
    });
    observer.observe(element.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [value]);
  return <strong ref={element} aria-label={statisticFormat.format(value)}>{statisticFormat.format(display)}</strong>;
}

function SupplementalContent({ kind, title, hideEmptySection }) {
  const list = useContentList({ kind }, false);
  if (!list.data?.items?.length) return hideEmptySection && list.isSuccess ? <span data-empty-school-section hidden /> : null;
  return <section>
    {title && <div className="section-title"><h2>{title}</h2></div>}
    <div className="grid">{list.data.items.map(item => <article className="box" key={item.id}>
      <h3>{item.title}</h3>
      {Number.isFinite(item.statisticValue) && <StatisticValue value={item.statisticValue} />}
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

function EditorImage({ url, preview }) {
  const [privatePreview, setPrivatePreview] = useState(null);
  useEffect(() => {
    if (preview || !url.startsWith('/api/school-media/files/')) return;
    const controller = new AbortController();
    let blob;
    api.get('/school-media/manage/' + url.split('/').at(-1) + '/file', {
      responseType: 'blob', signal: controller.signal,
    }).then(({ data }) => {
      if (!controller.signal.aborted) {
        blob = URL.createObjectURL(data);
        setPrivatePreview(blob);
      }
    }).catch(() => {});
    return () => {
      controller.abort();
      if (blob) URL.revokeObjectURL(blob);
    };
  }, [url, preview]);
  const source = preview ?? privatePreview ?? (url.startsWith('/api/school-media/files/') ? null : schoolMediaUrl(url));
  return source && <img src={source} alt="" width="64" height="48" style={{ objectFit: 'cover' }} />;
}

function ContentImages({ cover, gallery, resource, setCover, setGallery, setResource, uploading, setUploading }) {
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState(false);
  const [previews, setPreviews] = useState({});
  const blobs = useRef([]);
  useEffect(() => () => blobs.current.forEach(url => URL.revokeObjectURL(url)), []);
  const library = useQuery({
    queryKey: ['school-media', 'content-picker'],
    queryFn: async ({ signal }) => (await api.get('/school-media/manage', { signal })).data,
  });
  const select = (url, album) => {
    if (album) setGallery(items => items.includes(url) ? items : [...items, url].slice(0, 30));
    else setCover(url);
  };
  async function upload(files, album, attachment = false) {
    setError(false);
    setUploading(true);
    const batch = Array.from(files).slice(0, album ? 30 - gallery.length : 1);
    try {
      for (const [index, file] of batch.entries()) {
        const form = new FormData();
        form.set('file', file);
        setProgress(Math.round(index * 100 / batch.length));
        const { data } = await api.post('/school-media/manage', form, {
          headers: { 'Content-Type': 'multipart/form-data' },
          onUploadProgress: event => {
            if (event.total) setProgress(Math.round((index + event.loaded / event.total) * 100 / batch.length));
          },
        });
        const path = '/api/school-media/files/' + data.id;
        const preview = URL.createObjectURL(file);
        blobs.current.push(preview);
        setPreviews(previous => ({ ...previous, [path]: preview }));
        if (attachment) setResource(path);
        else select(path, album);
      }
      await library.refetch();
    } catch {
      setError(true);
    } finally {
      setUploading(false);
      setProgress(null);
    }
  }
  return <div className="formgrid">
    {[false, true].map(album => <fieldset className="box" key={String(album)}>
      <legend>{album ? "صور الألبوم" : "الصورة الرئيسية"}</legend>
      <label>اختيار من مكتبة الوسائط<select aria-label={album ? "صور الألبوم" : "الصورة الرئيسية"} value="" disabled={uploading || (album && gallery.length >= 30)}
        onChange={event => { if (event.target.value) select(event.target.value, album); }}>
        <option value="">اختر صورة</option>
        {(library.data ?? []).filter(item => item.mime.startsWith('image/')).map(item =>
          <option key={item.id} value={'/api/school-media/files/' + item.id}>{item.name}</option>)}
      </select></label>
      <label>رفع من الجهاز<input aria-label={album ? "رفع الصور" : "الصورة الرئيسية"} type="file" accept="image/jpeg,image/png,image/webp,image/gif" multiple={album}
        disabled={uploading || (album && gallery.length >= 30)} onChange={event => {
          if (event.target.files?.length) void upload(event.target.files, album);
          event.target.value = '';
        }} /></label>
      {(album ? gallery : [cover].filter(Boolean)).map(url =>
        <div className="actions" key={url}>
          <EditorImage url={url} preview={previews[url]} />
          <button type="button" className="btn small outline" onClick={() => album ? setGallery(items => items.filter(item => item !== url)) : setCover('')}>إزالة</button>
          {album && <button type="button" className="btn small outline" onClick={() => setCover(url)}>الصورة الرئيسية</button>}
        </div>)}
    </fieldset>)}
    <fieldset className="box">
      <legend>ملف أو فيديو</legend>
      <label>اختيار ملف<select value="" disabled={uploading} onChange={event => setResource(event.target.value)}>
        <option value="">اختر من المكتبة</option>
        {(library.data ?? []).filter(item => /^(video\/|application\/pdf)/.test(item.mime)).map(item =>
          <option key={item.id} value={'/api/school-media/files/' + item.id}>{item.name}</option>)}
      </select></label>
      <label>رفع فيديو أو ملف PDF<input type="file" accept="video/mp4,application/pdf" disabled={uploading} onChange={event => {
        if (event.target.files?.length) void upload(event.target.files, false, true);
        event.target.value = '';
      }} /></label>
      {resource && <button type="button" className="btn small outline" onClick={() => setResource('')}>إزالة الملف أو الرابط</button>}
    </fieldset>
    {progress !== null && <progress value={progress} max="100" aria-label={"رفع الصور"} />}
    {error && <p role="alert">تعذّر رفع الملف. تحقّق من النوع والحجم. الحد الأقصى 10 ميغابايت.</p>}
  </div>;
}

function ContentEditor({ item, collection, pending, save, close }) {
  const { kind, section } = collection;
  const staff = kind === 'STAFF';
  const [cover, setCover] = useState(item.imageUrl ?? '');
  const [gallery, setGallery] = useState(item.images ?? []);
  const [resource, setResource] = useState(item.resourceUrl ?? '');
  const [uploading, setUploading] = useState(false);
  const [questions, setQuestions] = useState(item.questions ?? []);
  const changeQuestion = (index, next) => setQuestions(previous =>
    previous.map((question, position) => index === position ? { ...question, ...next } : question));
  function submit(event) {
    event.preventDefault();
    if (uploading) return;
    const form = new FormData(event.currentTarget);
    const time = form.get('startsAt');
    save({
      id: item.id,
      payload: {
        kind, title: form.get('title'), summary: form.get('summary'),
        category: section ? 'section:' + section : staff ? item.category ?? 'الكادر' : form.get('category'),
        ...(staff && { staffCount: Number(form.get('staffCount')) }),
        ...(kind === 'STAT' && { statisticSource: form.get('statisticSource') || null }),
        body: staff ? item.body ?? '' : form.get('body'), imageUrl: cover || null,
        resourceUrl: resource || null,
        images: gallery,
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
      <label>{staff ? 'المسمى الوظيفي' : 'العنوان'}<input name="title" required maxLength={160} defaultValue={item.title} /></label>
      {staff ? <label>عدد العاملين<input name="staffCount" type="number" required min={0} max={100000} defaultValue={item.questions?.staffCount ?? ''} /></label>
        : !section && <label>التصنيف<input name="category" required maxLength={80} defaultValue={item.category} /></label>}
      {kind === 'STAT' && <label>مصدر الرقم<select name="statisticSource" defaultValue={item.statisticSource ?? ''}>
        <option value="">إحصائية يدوية</option>
        <option value="students">الطلاب النشطون المعتمدون</option>
        <option value="teachers">المحفظون النشطون</option>
        <option value="circles">الحلقات النشطة</option>
        <option value="attendance">سجلات الحضور والتأخر</option>
        <option value="achievements">الإنجازات المنشورة</option>
        <option value="applications">عدد طلبات الالتحاق</option>
      </select></label>}
      {!staff && <label>رابط الملف أو التسجيل<input type="text" inputMode="url" name="resourceUrl" maxLength={2048} value={resource} onChange={event => setResource(event.target.value)} /></label>}
      {kind === 'EVENT' && <label>موعد الفعالية<input type="datetime-local" required name="startsAt" defaultValue={localTime} /></label>}
    </div>
    <label>{staff ? 'وصف المهام' : 'الملخص'}<textarea name="summary" required maxLength={500} defaultValue={item.summary} /></label>
    {!staff && <label>المحتوى<textarea name="body" maxLength={12000} defaultValue={item.body} /></label>}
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
    {!staff && <ContentImages cover={cover} gallery={gallery} resource={resource} setCover={setCover} setGallery={setGallery} setResource={setResource} uploading={uploading} setUploading={setUploading} />}
    <label className="check"><input type="checkbox" name="published" defaultChecked={item.published} /> نشر على الموقع</label>
    <div className="actions">
      <button className="btn" type="submit" disabled={pending || uploading}>حفظ</button>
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
    {item && <ContentEditor key={item.id ?? 'new'} item={item} collection={collection} save={save.mutate} pending={save.isPending} close={() => setItem(null)} />}
    {removing && <div className="box" role="alertdialog" aria-label="تأكيد حذف المحتوى">
      <p>هل تريد حذف «{removing.title}»؟</p>
      <button className="btn" disabled={remove.isPending} onClick={() => remove.mutate(removing.id)}>تأكيد الحذف</button>{' '}
      <button className="btn outline" onClick={() => setRemoving(null)}>إلغاء</button>
    </div>}
    <Status query={list} />
    <div className="tablewrap"><table>
      <thead><tr><th>{collection.kind === 'STAFF' ? 'المسمى الوظيفي' : 'العنوان'}</th><th>{collection.kind === 'STAFF' ? 'عدد العاملين' : collection.section ? 'القسم' : 'التصنيف'}</th><th>الحالة</th><th>الإجراءات</th></tr></thead>
      <tbody>{(list.data?.items ?? []).map(row => <tr key={row.id}>
        <td>{row.title}</td><td>{collection.section ? collection.adminTitle : collection.kind === 'STAFF' ? row.questions?.staffCount ?? '—' : row.category}</td><td>{row.published ? 'منشور' : 'مسودة'}</td>
        <td><div className="actions">
          <button className="btn small outline" onClick={() => { save.reset(); setItem(row); }}>تعديل</button>
          <button className="btn small outline" onClick={() => { remove.reset(); setRemoving(row); }}>حذف</button>
        </div></td>
      </tr>)}</tbody>
    </table></div>
  </>;
}
