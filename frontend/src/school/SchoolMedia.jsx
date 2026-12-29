import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

const mediaPath = id => '/api/school-media/files/' + id;
const managePath = '/school-media/manage';
const mediaKey = ['school-media'];

export function schoolMediaUrl(path, thumbnail = false) {
  if (!path?.startsWith('/api/school-media/files/')) return path;
  const base = new URL(api.defaults.baseURL || '/api', window.location.origin);
  const url = new URL(base.href.replace(/\/$/, '') + path.slice('/api'.length));
  if (thumbnail) url.searchParams.set('size', 'thumb');
  return url.href;
}

function MediaMetadata({ item, busy, save, close }) {
  return <form className="box" onSubmit={event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    save({ id: item.id, name: fields.get('name'), alt: fields.get('alt'), published: fields.has('published') });
  }}>
    <div className="formgrid">
      <label>اسم الملف<input name="name" required maxLength={180} defaultValue={item.name} /></label>
      <label>وصف بديل<input name="alt" maxLength={180} defaultValue={item.alt} /></label>
    </div>
    <label className="check"><input name="published" type="checkbox" defaultChecked={item.published} /> إتاحة الملف للزوار</label>
    <div className="actions">
      <button type="submit" className="btn" disabled={busy}>حفظ الملف</button>
      <button type="button" className="btn outline" onClick={close}>إلغاء</button>
    </div>
  </form>;
}

function MediaPreview({ item, close }) {
  const [url, setUrl] = useState(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl;
    api.get(managePath + '/' + item.id + '/file', { responseType: 'blob', signal: controller.signal })
      .then(({ data }) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(data);
        setUrl(objectUrl);
      })
      .catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id]);
  return <section className="box" aria-label="معاينة الملف">
    <div className="between"><h3>{item.name}</h3><button className="btn small outline" onClick={close}>إغلاق المعاينة</button></div>
    {failed ? <p role="alert">تعذّر تحميل الملف.</p> : url
      ? item.mime.startsWith('image/') ? <img src={url} alt={item.alt} style={{ maxHeight: 420, maxWidth: '100%' }} />
        : item.mime === 'video/mp4' ? <video className="cms-video" controls preload="metadata" src={url} />
        : <a className="btn outline" href={url} download={item.name}>تنزيل الملف</a>
      : <p role="status">جارٍ تحميل الملف…</p>}
  </section>;
}

export function SchoolMediaManagement() {
  const client = useQueryClient();
  const [search, setSearch] = useState('');
  const [selected, edit] = useState(null);
  const [preview, setPreview] = useState(null);
  const [deleting, confirmDelete] = useState(null);
  const [copied, setCopied] = useState(false);
  const result = useQuery({
    queryKey: [...mediaKey, search],
    queryFn: async ({ signal }) => (await api.get(managePath, { params: search ? { q: search } : {}, signal })).data,
  });
  const refresh = () => client.invalidateQueries({ queryKey: mediaKey });
  const upload = useMutation({
    mutationFn: async file => {
      const form = new FormData();
      form.append('file', file);
      return (await api.post(managePath, form, { headers: { 'Content-Type': 'multipart/form-data' } })).data;
    },
    onSuccess: async item => { edit(item); await refresh(); },
  });
  const save = useMutation({
    mutationFn: ({ id, ...values }) => api.patch(managePath + '/' + id, values),
    onSuccess: async () => { edit(null); await refresh(); },
  });
  const remove = useMutation({
    mutationFn: id => api.delete(managePath + '/' + id),
    onSuccess: async () => { confirmDelete(null); setPreview(null); await refresh(); },
  });
  return <section>
    <div className="section-title">
      <h2>ملفات مكتبة الوسائط</h2>
      <label className="btn">رفع ملف
        <input aria-label="رفع ملف" type="file" accept="image/png,image/jpeg,image/webp,image/gif,application/pdf,video/mp4"
          style={{ maxWidth: 180, width: '100%' }} disabled={upload.isPending}
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) upload.mutate(file);
          }} />
      </label>
    </div>
    <div className="searchbar">
      <input type="search" maxLength={160} aria-label="ابحث في الملفات" placeholder="ابحث في الملفات" value={search} onChange={event => setSearch(event.target.value)} />
    </div>
    {copied && <p role="status">نُسخ رابط الملف.</p>}
    {(upload.isError || save.isError || remove.isError || result.isError) && <p role="alert">
      {save.error?.response?.status === 409 || remove.error?.response?.status === 409
        ? 'أزل الملف من المحتوى المرتبط به أولًا.' : 'تعذّرت العملية. تحقق من نوع الملف والصلاحيات.'}
    </p>}
    {selected && <MediaMetadata key={selected.id} item={selected} busy={save.isPending} save={save.mutate} close={() => edit(null)} />}
    {preview && <MediaPreview key={preview.id} item={preview} close={() => setPreview(null)} />}
    {deleting && <div className="box" role="alertdialog" aria-label="تأكيد حذف الملف">
      <p>حذف «{deleting.name}» من المكتبة؟</p>
      <div className="actions">
        <button className="btn" disabled={remove.isPending} onClick={() => remove.mutate(deleting.id)}>تأكيد حذف الملف</button>
        <button className="btn outline" onClick={() => confirmDelete(null)}>إلغاء</button>
      </div>
    </div>}
    {result.isPending && <p role="status">جارٍ تحميل الملفات…</p>}
    {result.data?.length === 0 && <p>لا توجد ملفات.</p>}
    <div className="grid">
      {result.data?.map(item => <article className="card" key={item.id}>
        {item.published && item.mime.startsWith('image/') &&
          <img className="photo" src={schoolMediaUrl(mediaPath(item.id), true)} alt={item.alt} loading="lazy" decoding="async" style={{ width: '100%', objectFit: 'cover' }} />}
        <div className="body">
          <span className="tag">{item.published ? 'منشور' : 'خاص'}</span><h3>{item.name}</h3>
          <div className="actions">
            <button className="btn small outline" onClick={() => setPreview(item)}>معاينة</button>
            <button className="btn small outline" onClick={() => { save.reset(); edit(item); }}>تعديل الملف</button>
            <button className="btn small outline" onClick={() => { remove.reset(); confirmDelete(item); }}>حذف الملف</button>
          </div>
          {item.published && <div className="actions">
            <input aria-label="رابط الملف المنشور" readOnly value={mediaPath(item.id)} onFocus={event => event.currentTarget.select()} />
            <button className="btn small outline" onClick={() => {
              setCopied(false);
              navigator.clipboard?.writeText(mediaPath(item.id)).then(() => setCopied(true)).catch(() => undefined);
            }}>نسخ الرابط</button>
          </div>}
        </div>
      </article>)}
    </div>
  </section>;
}
