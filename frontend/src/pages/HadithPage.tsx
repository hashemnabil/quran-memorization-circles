import { useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import content from './hadith-content.json';
import './hadith.css';

type Hadith = typeof content.hadiths[number] & { narrator?: string };
const groups: Record<string, string> = { all: 'الكل', ...content.groups };
const number = new Intl.NumberFormat('ar', { numberingSystem: 'arab' });
const pageSize = 12;
const fields = [
  { name: 'title', label: 'العنوان', max: 120 },
  { name: 'quote', label: 'نص الحديث', max: 10000, multiline: true },
  { name: 'narrator', label: 'الراوي', max: 160 },
  { name: 'source', label: 'المصدر ورقم الحديث', max: 200 },
  { name: 'meaning', label: 'شرح المعنى', max: 5000, multiline: true },
] as const;

function normalize(value: string) {
  return value.normalize('NFD').replace(/\p{M}|ـ/gu, '').replace(/ى/g, 'ي').trim();
}

export default function HadithPage() {
  const user = useAuthStore(state => state.user);
  const admin = user?.role === 'ADMIN' || user?.role === 'FOUNDER';
  const queryClient = useQueryClient();
  const queryKey = ['hadiths', user?.id];
  const added = useQuery({ queryKey, queryFn: async () => {
    const { data } = await api.get<Hadith[]>('/hadiths');
    if (!Array.isArray(data)) throw new Error('تعذّر جلب إضافات الإدارة.');
    return data;
  }, networkMode: 'always', retry: false });
  const [group, setGroup] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const formDialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const keyword = normalize(search);
  const entries: Hadith[] = [...(added.data ?? []), ...content.hadiths];
  const matches = entries.filter(item =>
    (group === 'all' || item.group === group) && normalize([groups[item.group], item.title, item.quote, item.narrator, item.source, item.meaning].join(' ')).includes(keyword));
  const pages = Math.ceil(matches.length / pageSize);
  const visiblePage = Math.min(page, Math.max(0, pages - 1));

  async function addHadith(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!admin || saving) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, String(value).trim()]));
    if (Object.values(data).some(value => !value)) { setError('عبّئ جميع الحقول.'); return; }
    setSaving(true);
    setError('');
    setStatus('');
    try {
      const { data: created } = await api.post<Hadith>('/hadiths', data);
      if (!created?.id || !Object.prototype.hasOwnProperty.call(content.groups, created.group)) throw new Error('تعذّر تأكيد نشر الحديث.');
      queryClient.setQueryData<Hadith[]>(queryKey, current => [created, ...(current ?? []).filter(item => item.id !== created.id)]);
      void queryClient.invalidateQueries({ queryKey });
      setGroup(created.group);
      setSearch('');
      setPage(0);
      form.reset();
      formDialog.current?.close();
      setStatus('نُشر الحديث في المكتبة.');
    } catch (cause) {
      setError(apiError(cause, 'تعذّر نشر الحديث. تحقق من الاتصال وحاول مجددًا.'));
    } finally { setSaving(false); }
  }

  return <div className="hadith-page" dir="rtl">
    <header><h1>الأحاديث النبوية</h1><p>أحاديث مختارة مع شرح مبسّط للمعنى</p>
      {admin && <button type="button" className="hadith-add" onClick={() => { setError(''); formDialog.current?.showModal(); }}>إضافة حديث</button>}
    </header>
    {status && <p role="status" className="mt-3">{status}</p>}
    <div className="layout">
      <aside className="filters"><label>البحث في الأحاديث<input type="search" value={search} onChange={event => { setSearch(event.target.value); setPage(0); }} placeholder="مثال: القرآن أو الصدقة" /></label>
        <nav aria-label="موضوعات الأحاديث">{Object.entries(groups).map(([id, label]) => <button key={id} type="button" aria-pressed={group === id} onClick={() => { setGroup(id); setPage(0); }}>{label}</button>)}</nav>
      </aside>
      <section className="result" aria-labelledby="hadith-heading">
        <h2 id="hadith-heading" ref={heading} tabIndex={-1} aria-live="polite">{group === 'all' ? 'الأحاديث المختارة' : groups[group]} ({number.format(matches.length)})</h2>
        {added.isError && <div className="mb-3 flex flex-wrap items-center gap-2 text-sm">
          <p role="status">تعذّر جلب إضافات الإدارة حاليًا.</p>
          <button type="button" className="btn-secondary" disabled={added.isFetching} onClick={() => void added.refetch()}>{added.isFetching ? 'جارٍ التحميل…' : 'إعادة المحاولة'}</button>
        </div>}
        {!matches.length && <p>ما في أحاديث تطابق بحثك.</p>}
        {matches.slice(visiblePage * pageSize, (visiblePage + 1) * pageSize).map(item => <article className="hadith-card" key={item.id}>
          <h3>{item.title}</h3><blockquote className="quote">{item.quote}</blockquote>
          <p className="source">{[item.narrator, item.source].filter(Boolean).join(' · ')}</p>
          <p className="meaning"><strong>شرح المعنى</strong>{item.meaning}</p>
        </article>)}
        {pages > 1 && <nav className="pager" aria-label="صفحات النتائج">
          <button type="button" disabled={visiblePage === 0} onClick={() => { setPage(visiblePage - 1); heading.current?.focus(); }}>السابق</button>
          <span>{number.format(visiblePage + 1)} من {number.format(pages)}</span>
          <button type="button" disabled={visiblePage + 1 >= pages} onClick={() => { setPage(visiblePage + 1); heading.current?.focus(); }}>التالي</button>
        </nav>}
      </section>
    </div>
    {admin && <dialog ref={formDialog} className="hadith-dialog" aria-labelledby="hadith-add-title" onCancel={event => { if (saving) event.preventDefault(); }}>
      <h2 id="hadith-add-title" className="text-lg font-bold">إضافة حديث</h2>
      <form onSubmit={addHadith} className="mt-3 grid gap-3">
        <label>الباب<select className="input mt-1" name="group" required>{Object.entries(content.groups).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {fields.map(field => <label key={field.name}>{field.label}{'multiline' in field
          ? <textarea className="input mt-1" name={field.name} maxLength={field.max} rows={3} required />
          : <input className="input mt-1" name={field.name} maxLength={field.max} required />}</label>)}
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap gap-2"><button type="submit" className="btn-primary" disabled={saving}>{saving ? 'جارٍ النشر…' : 'نشر الحديث'}</button><button type="button" className="btn-secondary" disabled={saving} onClick={() => formDialog.current?.close()}>إلغاء</button></div>
      </form>
    </dialog>}
  </div>;
}
