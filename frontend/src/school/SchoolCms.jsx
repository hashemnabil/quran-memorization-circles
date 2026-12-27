import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { Link, useSearchParams } from 'react-router-dom';
import { publicPageLabels, isSchoolPageVisible } from './routes';
import { ContentManagement } from './ManagedContent';
import { schoolMediaUrl } from './SchoolMedia';
import { normalizeSocialUrl, parseSocialUrl, socialPlatforms } from './SocialLinks';

const cmsKey = ['school-cms'];
const base = '/school-cms/';
const navigation = Object.entries({
  home: 'الرئيسية', about: 'من نحن', programs: 'البرامج', news: 'الإعلام',
  achievements: 'الإنجازات', kids: 'عالم الطفل', services: 'الخدمات الإلكترونية', contact: 'تواصل معنا',
}).map(([route, label]) => ({ route, label, visible: true }));
const labels = {
  hero: 'الواجهة الترحيبية', stats: 'المدرسة في أرقام', services: 'اختصارات الخدمات', about: 'من نحن',
  programs: 'برامجنا القرآنية', news: 'أخبارنا وأنشطتنا', achievements: 'الإنجازات', events: 'الفعاليات', gallery: 'معرض الوسائط', reviews: 'آراء وتجارب الأهالي',
  donate: 'ساهم معنا', contact: 'تواصل مع المدرسة',
};
const copyFields = {"heroTitle":"عنوان الترحيب","heroText":"نص الترحيب","aboutText":"نبذة عن المدرسة","contactAddress":"العنوان","contactEmail":"البريد الإلكتروني","contactPhone":"رقم التواصل","footerText":"نص الفوتر"};
const blocks = Object.keys(labels).map(id => ({ id, visible: true }));
const defaults = {
  name: 'مدرسة عبدالله بن عمر', tagline: 'لتعليم القرآن الكريم والسنة النبوية',
  title: '', description: '', logoMediaId: null, heroMediaId: null, navigation, blocks, sections: [],
};

export const isCmsAdmin = route => ['admin', 'admin-builder', 'admin-settings', 'admin-preview', 'admin-publishing'].includes(route);
export function usePublishedSchoolConfiguration() {
  return useQuery({
    queryKey: [...cmsKey, 'published'], retry: false, staleTime: 0,
    queryFn: async ({ signal }) => (await api.get(base + 'published', { signal })).data,
  });
}

function Arrangement({ items, name, onChange, custom, saved = [] }) {
  function move(index, amount) {
    const next = [...items];
    [next[index], next[index + amount]] = [next[index + amount], next[index]];
    onChange(next);
  }
  function update(index, patch) {
    onChange(items.map((item, current) => index === current ? { ...item, ...patch } : item));
  }
  return <div className="box">
    <h2>{name}</h2>
    {items.map((item, index) => <div className="cms-section-row" key={item.id}>
      {custom ? <div className="formgrid">
        <label>عنوان القسم<input required maxLength={100} value={item.title} onChange={event => update(index, { title: event.target.value })} /></label>
        <label>وصف القسم<textarea maxLength={500} value={item.description} onChange={event => update(index, { description: event.target.value })} /></label>
      </div> : <strong>{labels[item.id]}</strong>}
      <div className="actions">
        <label className="check"><input type="checkbox" checked={item.visible} onChange={event => update(index, { visible: event.target.checked })} /> إظهار</label>
        <button type="button" className="btn small outline" disabled={index === 0} onClick={() => move(index, -1)}>لأعلى</button>
        <button type="button" className="btn small outline" disabled={index === items.length - 1} onClick={() => move(index, 1)}>لأسفل</button>
        {custom && saved.some(section => section.id === item.id) && <Link className="btn small outline" to={'?section=' + item.id}>إدارة المنشورات</Link>}
        {custom && !saved.some(section => section.id === item.id) && <button type="button" className="btn small outline" onClick={() => onChange(items.filter(section => section.id !== item.id))}>إزالة القسم الجديد</button>}
      </div>
    </div>)}
  </div>;
}

function ConfigEditor({ route, item }) {
  const queryClient = useQueryClient();
  const media = useQuery({
    queryKey: ['school-media', 'branding'], enabled: route === 'admin-settings',
    queryFn: async ({ signal }) => (await api.get('/school-media/manage', { signal })).data,
  });
  const [draft, setDraft] = useState(() => {
    const saved = item.draft.blocks ?? [];
    const savedNavigation = item.draft.navigation ?? [];
    const fullNavigation = [...savedNavigation, ...navigation.filter(link => !savedNavigation.some(entry => entry.route === link.route))];
    return { ...defaults, ...item.draft, navigation: fullNavigation, pageVisibility: Object.keys(publicPageLabels).map(route => ({ route, visible: isSchoolPageVisible(route, item.draft) })), sections: item.draft.sections ?? [], blocks: [
      ...saved, ...blocks.filter(block => !saved.some(entry => entry.id === block.id)),
    ] };
  });
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [params] = useSearchParams();
  const section = item.draft.sections?.find(entry => entry.id === params.get('section'));
  const field = (name, value) => { setDirty(true); setMessage(''); setDraft(previous => ({ ...previous, [name]: value })); };
  const refresh = () => queryClient.invalidateQueries({ queryKey: cmsKey });
  const uploadHero = useMutation({
    mutationFn: async file => {
      const form = new FormData();
      form.set('file', file);
      const { data } = await api.post('/school-media/manage', form, { headers: { 'Content-Type': 'multipart/form-data' } });
      await api.patch('/school-media/manage/' + data.id, { name: data.name, alt: data.alt ?? '', published: true });
      return data.id;
    },
    onSuccess: async id => {
      field('heroMediaId', id);
      await queryClient.invalidateQueries({ queryKey: ['school-media'] });
    },
  });
  const save = useMutation({
    mutationFn: () => api.patch(base + 'manage', { ...draft, revision: item.revision }),
    onSuccess: async () => { setDirty(false); setMessage('حُفظت المسودة.'); await refresh(); },
  });
  const publish = useMutation({
    mutationFn: () => api.post(base + 'publish', { revision: item.revision }),
    onSuccess: async () => {
      setMessage('تم النشر.');
      await Promise.all([refresh(), queryClient.invalidateQueries({ queryKey: ['school-content', 'published'] })]);
    },
  });
  if (route === 'admin-builder' && section) return <>
    <Link className="link" to="/admin/website/builder">العودة إلى أقسام المحتوى</Link>
    <ContentManagement key={section.id} collection={{ kind: 'NEWS', section: section.id, adminTitle: section.title, placeholder: 'ابحث في المنشورات' }} />
  </>;
  return <form className="cms-editor" onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    {route === 'admin-settings' && <div className="box">
      <h1>إدارة الموقع</h1>
      <div className="formgrid">
        <label>اسم المدرسة<input required maxLength={120} value={draft.name} onChange={event => field('name', event.target.value)} /></label>
        <label>الوصف المرافق للشعار<input maxLength={140} value={draft.tagline} onChange={event => field('tagline', event.target.value)} /></label>
      </div>
      {route === 'admin-settings' && <div className="formgrid">
        {['logoMediaId', 'heroMediaId'].map((key, index) => <label key={key}>{index === 0 ? 'شعار الموقع' : 'صورة الترحيب'}
          <select value={draft[key] ?? ''} onChange={event => field(key, event.target.value || null)}>
            <option value="">الأصل المعتمد في التصميم</option>
            {media.data?.filter(file => file.published && file.mime.startsWith('image/')).map(file =>
              <option key={file.id} value={file.id}>{file.name}</option>)}
            {draft[key] && !media.data?.some(file => file.id === draft[key]) && <option value={draft[key]}>الصورة المحددة حاليًا</option>}
          </select>
        </label>)}
      </div>}
      <label>رفع صورة الترحيب من الجهاز
        <input type="file" accept="image/jpeg,image/png,image/webp,image/gif" disabled={uploadHero.isPending || save.isPending || publish.isPending} onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (file) uploadHero.mutate(file);
        }} />
      </label>
      {uploadHero.isPending && <p role="status">جارٍ رفع الصورة…</p>}
      {uploadHero.isError && <p role="alert">تعذّر رفع الصورة. تحقق من نوعها وحجمها، أو اختر صورة من مكتبة الوسائط.</p>}
      {draft.heroMediaId && <img className="cms-hero-preview" src={schoolMediaUrl('/api/school-media/files/' + draft.heroMediaId)} alt="معاينة صورة الترحيب" />}
    </div>}
    {route === 'admin-settings' && <div className="box formgrid">
      {Object.entries(copyFields).map(([key, label]) => <label key={key}>{label}
        <textarea maxLength={500} value={draft[key] ?? ''} onChange={event => field(key, event.target.value)} />
      </label>)}
    </div>}
    {route === 'admin-settings' && <fieldset className="box">
      <legend>روابط منصات التواصل</legend>
      {(draft.socialLinks ?? []).map((link, index, links) => {
        const change = patch => field('socialLinks', links.map((entry, position) => position === index ? { ...entry, ...patch } : entry));
        return <div className="formgrid" key={index}>
          <label>المنصة<select value={link.platform} onChange={event => change({ platform: event.target.value })}>
            {Object.entries(socialPlatforms).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
          </select></label>
          <label>اسم الحساب أو المنصة<input maxLength={60} value={link.label} onChange={event => change({ label: event.target.value })} /></label>
          <label>رابط الحساب<input inputMode="url" dir="ltr" required maxLength={500} value={link.url} onChange={event => {
            const input = event.currentTarget;
            const url = normalizeSocialUrl(input.value);
            input.setCustomValidity(url && !parseSocialUrl(url) ? 'أدخل رابطًا صالحًا يبدأ بـ https://.' : '');
            change({ url });
          }} placeholder="https://" /></label>
          <button type="button" className="btn outline" onClick={() => field('socialLinks', links.filter((_, position) => position !== index))}>إزالة الرابط</button>
        </div>;
      })}
      <button type="button" className="btn outline" disabled={(draft.socialLinks?.length ?? 0) >= 20} onClick={() => field('socialLinks', [...(draft.socialLinks ?? []), { platform: 'whatsapp', label: '', url: '' }])}>إضافة رابط</button>
    </fieldset>}
    {route === 'admin-builder' && <>
      <div className="section-title"><h1>ترتيب وظهور الأقسام</h1><button type="button" className="btn" disabled={draft.sections.length >= 40} onClick={() => field('sections', [...draft.sections, { id: crypto.randomUUID(), title: '', description: '', visible: true }])}>إضافة قسم</button></div>
      <div className="box">
        <h2>ظهور صفحات الموقع</h2>
        <p>إخفاء الصفحة لا يحذف محتواها. يُطبق التغيير بعد حفظ المسودة ونشرها.</p>
        <div className="cms-visibility-grid">
          {draft.pageVisibility.map((page, index) => <label className="cms-visibility-row" key={page.route}>
            <strong>{publicPageLabels[page.route]}</strong>
            <span className={page.visible ? 'cms-visible' : 'cms-hidden'}>{page.visible ? 'ظاهرة' : 'مخفية'}</span>
            <input type="checkbox" checked={page.visible} onChange={event => field('pageVisibility', draft.pageVisibility.map((entry, i) => i === index ? { ...entry, visible: event.target.checked } : entry))} aria-label={'إظهار ' + publicPageLabels[page.route]} />
          </label>)}
        </div>
      </div>
      <div className="box">
        <h2>ترتيب القائمة الرئيسية</h2>
        {draft.navigation.map((link, index) => {
          const move = amount => {
            const next = [...draft.navigation];
            [next[index], next[index + amount]] = [next[index + amount], next[index]];
            field('navigation', next);
          };
          return <div className="cms-section-row" key={link.route}>
            <strong>{link.label}</strong>
            <div className="actions">
              <label className="check"><input type="checkbox" checked={link.visible} onChange={event => field('navigation', draft.navigation.map((entry, i) => i === index ? { ...entry, visible: event.target.checked } : entry))} /> إظهار في القائمة</label>
              <button type="button" className="btn small outline" disabled={index === 0} onClick={() => move(-1)}>لأعلى</button>
              <button type="button" className="btn small outline" disabled={index === draft.navigation.length - 1} onClick={() => move(1)}>لأسفل</button>
            </div>
          </div>;
        })}
      </div>
      <Arrangement items={draft.sections} saved={item.draft.sections} name="الأقسام المضافة" custom onChange={items => field('sections', items)} />
      <Arrangement items={draft.blocks} name="الأقسام الأساسية" onChange={items => field('blocks', items)} />
    </>}
    <div className="actions">
      <button className="btn" disabled={!dirty || save.isPending || publish.isPending || uploadHero.isPending}>حفظ المسودة</button>
      <button className="btn outline" type="button" disabled={item.revision === 0 || dirty || save.isPending || publish.isPending || uploadHero.isPending} onClick={() => publish.mutate()}>نشر الإعدادات</button>
    </div>
    {message && <p className="success" role="status">{message}</p>}
    {(save.isError || publish.isError) && <p role="alert">تعذّر حفظ التغيير. أعد تحميل الصفحة إذا عدّل مدير آخر المسودة.</p>}
  </form>;
}

function ordered(value) {
  if (Array.isArray(value)) return value.map(ordered);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])]));
  return value;
}
function Publishing({ item }) {
  const queryClient = useQueryClient();
  const changed = JSON.stringify(ordered(item.draft)) !== JSON.stringify(ordered(item.published));
  const publish = useMutation({
    mutationFn: () => api.post(base + 'publish', { revision: item.revision }),
    onSuccess: async () => {
      await Promise.all([queryClient.invalidateQueries({ queryKey: cmsKey }), queryClient.invalidateQueries({ queryKey: ['school-content', 'published'] })]);
    },
  });
  return <div className="cms-editor">
    <div className="box">
      <h1>النشر</h1>
      <div className="cms-publish-status">
        <strong>{changed ? 'توجد تغييرات غير منشورة' : 'لا توجد تغييرات معلقة'}</strong>
        <p>{changed ? 'انشر المسودة لتطبيق إعدادات الموقع وترتيب الصفحات على الواجهة العامة.' : 'الإعدادات المحفوظة مطابقة للنسخة المنشورة.'}</p>
        <div className="actions">
          <button className="btn" disabled={!changed || !item.revision || publish.isPending} onClick={() => publish.mutate()}>{publish.isPending ? 'جارٍ النشر…' : 'نشر الإعدادات'}</button>
          <a className="btn outline" href="/" target="_blank" rel="noopener noreferrer">معاينة الموقع العام</a>
        </div>
        {publish.isSuccess && <p className="success" role="status">تم النشر بنجاح.</p>}
        {publish.isError && <p role="alert">تعذّر النشر. حدّث الصفحة ثم أعد المحاولة.</p>}
      </div>
    </div>
    <div className="box"><h2>نشر المحتوى</h2><p>يمكن نشر أو إخفاء كل خبر أو برنامج أو مادة من صفحة إدارة المحتوى الخاصة به.</p><Link className="btn outline" to="/admin/website/content">إدارة المحتوى</Link></div>
  </div>;
}
export function SchoolCmsAdmin({ route }) {
  const config = useQuery({
    queryKey: [...cmsKey, 'manage'], retry: false, meta: { persistOffline: false },
    queryFn: async ({ signal }) => (await api.get(base + 'manage', { signal })).data,
  });
  if (config.isPending) return <p role="status">جارٍ تحميل إعدادات الموقع…</p>;
  if (config.isError) return <p role="alert">تعذّر تحميل إعدادات الموقع.</p>;
  if (route === 'admin-publishing') return <Publishing item={config.data} />;
  return <ConfigEditor key={route + config.data.revision} route={route === 'admin-preview' ? 'admin-settings' : route} item={config.data} />;
}
