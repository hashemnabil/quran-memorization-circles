import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const cmsKey = ['school-cms'];
const base = '/school-cms/';
const navigation = Object.entries({
  home: 'الرئيسية', about: 'من نحن', programs: 'البرامج', news: 'الإعلام',
  achievements: 'الإنجازات', kids: 'عالم الطفل', services: 'الخدمات الإلكترونية', contact: 'تواصل معنا',
}).map(([route, label]) => ({ route, label, visible: true }));
const labels = {
  hero: 'الواجهة الترحيبية', services: 'اختصارات الخدمات', programs: 'برامجنا القرآنية', about: 'من نحن',
  stats: 'المدرسة في أرقام', news: 'أخبارنا وأنشطتنا', reviews: 'آراء وتجارب الأهالي',
  donate: 'ساهم معنا', contact: 'تواصل مع المدرسة',
};
const blocks = Object.keys(labels).map(id => ({ id, visible: true }));
const defaults = {
  name: 'مدرسة عبدالله بن عمر', tagline: 'لتعليم القرآن الكريم والسنة النبوية',
  title: '', description: '', logoMediaId: null, heroMediaId: null, navigation, blocks,
};

export const isCmsAdmin = route => ['admin', 'admin-pages', 'admin-builder', 'admin-settings', 'admin-preview', 'admin-profile'].includes(route);
export function usePublishedSchoolConfiguration() {
  return useQuery({
    queryKey: [...cmsKey, 'published'], retry: false, staleTime: 0,
    queryFn: async ({ signal }) => (await api.get(base + 'published', { signal })).data,
  });
}

function Arrangement({ items, name, onChange, isNavigation }) {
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
    {items.map((item, index) => <div className="item" key={item.route ?? item.id}>
      {isNavigation
        ? <input aria-label={'اسم الرابط ' + item.route} required maxLength={60} value={item.label} onChange={event => update(index, { label: event.target.value })} />
        : <strong>{labels[item.id]}</strong>}
      <div className="actions">
        <label className="check"><input type="checkbox" checked={item.visible} onChange={event => update(index, { visible: event.target.checked })} /> إظهار</label>
        <button type="button" className="btn small outline" disabled={index === 0} onClick={() => move(index, -1)}>لأعلى</button>
        <button type="button" className="btn small outline" disabled={index === items.length - 1} onClick={() => move(index, 1)}>لأسفل</button>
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
  const [draft, setDraft] = useState({ ...defaults, ...item.draft });
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const field = (name, value) => { setDirty(true); setMessage(''); setDraft(previous => ({ ...previous, [name]: value })); };
  const refresh = () => queryClient.invalidateQueries({ queryKey: cmsKey });
  const save = useMutation({
    mutationFn: () => api.patch(base + 'manage', { ...draft, revision: item.revision }),
    onSuccess: async () => { setDirty(false); setMessage('حُفظت المسودة.'); await refresh(); },
  });
  const publish = useMutation({
    mutationFn: () => api.post(base + 'publish', { revision: item.revision }),
    onSuccess: async () => { setMessage('نُشرت الإعدادات.'); await refresh(); },
  });
  return <form onSubmit={event => { event.preventDefault(); save.mutate(); }}>
    {(route === 'admin-profile' || route === 'admin-settings') && <div className="box">
      <h1>{route === 'admin-profile' ? 'تعريف المدرسة والتواصل' : 'الهوية والإعدادات'}</h1>
      <div className="formgrid">
        <label>اسم المدرسة<input required maxLength={120} value={draft.name} onChange={event => field('name', event.target.value)} /></label>
        <label>الوصف المرافق للشعار<input maxLength={140} value={draft.tagline} onChange={event => field('tagline', event.target.value)} /></label>
        <label>عنوان الموقع<input maxLength={160} value={draft.title} onChange={event => field('title', event.target.value)} /></label>
        <label>وصف الموقع<input maxLength={300} value={draft.description} onChange={event => field('description', event.target.value)} /></label>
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
    </div>}
    {route === 'admin-pages' && <Arrangement items={draft.navigation} name="الصفحات والقوائم" isNavigation onChange={items => field('navigation', items)} />}
    {route === 'admin-builder' && <Arrangement items={draft.blocks} name="منشئ الصفحات" onChange={items => field('blocks', items)} />}
    <div className="actions">
      <button className="btn" disabled={!dirty || save.isPending || publish.isPending}>حفظ المسودة</button>
      <button className="btn outline" type="button" disabled={item.revision === 0 || dirty || save.isPending || publish.isPending} onClick={() => publish.mutate()}>نشر الإعدادات</button>
    </div>
    {message && <p className="success" role="status">{message}</p>}
    {(save.isError || publish.isError) && <p role="alert">تعذّر حفظ التغيير. أعد تحميل الصفحة إذا عدّل مدير آخر المسودة.</p>}
  </form>;
}

function Dashboard() {
  const dashboard = useQuery({
    queryKey: [...cmsKey, 'dashboard'], meta: { persistOffline: false },
    queryFn: async ({ signal }) => (await api.get(base + 'dashboard', { signal })).data,
  });
  return <><h1>نظرة عامة</h1>{dashboard.isError ? <p role="alert">تعذّر جلب الإحصائيات.</p>
    : <div className="metricsgrid">{Object.entries(dashboard.data ?? {}).map(([name, value]) =>
      <div className="box" key={name}><strong>{value}</strong><p>{name}</p></div>)}</div>}</>;
}

export function SchoolCmsAdmin({ route, renderPreview }) {
  const config = useQuery({
    queryKey: [...cmsKey, 'manage'], enabled: route !== 'admin', retry: false, meta: { persistOffline: false },
    queryFn: async ({ signal }) => (await api.get(base + 'manage', { signal })).data,
  });
  if (route === 'admin') return <Dashboard />;
  if (config.isPending) return <p role="status">جارٍ تحميل إعدادات الموقع…</p>;
  if (config.isError) return <p role="alert">تعذّر تحميل إعدادات الموقع.</p>;
  if (route === 'admin-preview') return <><h1>معاينة المسودة</h1>{renderPreview(config.data.draft)}</>;
  return <ConfigEditor key={route + config.data.revision} route={route} item={config.data} />;
}
