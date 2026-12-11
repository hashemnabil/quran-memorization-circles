import { normalizeMushafSearch, searchMushaf, type MushafSearchResult } from '@/lib/mushaf-search';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Button, Input } from '@/components/ui';
import { IconBook, IconChevronDown, IconDownload, IconMenu, IconSearch, IconX } from '@/components/ui/Icons';
import {
    mushafAsset, loadMushafPage, loadMushafFont, downloadMushaf, fullMushafRange,
    mushafOfflineBytes, pendingMushafDownload, type MushafDownloadRange, type MushafPage, type MushafWord,
} from '@/lib/mushaf';
import { Capacitor } from '@capacitor/core';
import { type LearningRules, type WordError } from '@/lib/learning-rules';
import { SURAHS } from '@/lib/quran-surahs';
import toast from 'react-hot-toast';
import './mushaf.css';

const juzPages = [1,22,42,62,82,102,121,142,162,182,201,222,242,262,282,302,322,342,362,382,402,422,442,462,482,502,522,542,562,582];
const hizbPages = [1,11,22,32,42,51,62,72,82,92,102,112,121,132,142,151,162,172,182,192,201,212,222,232,242,252,262,272,282,292,302,312,322,332,342,352,362,372,382,392,402,412,422,432,442,452,462,472,482,492,502,512,522,532,542,552,562,572,582,592];

export function MushafReader({ rules, errors, onChange, onClose, range, readOnly = false, browsing = false, context }: {
    rules: LearningRules;
    errors: WordError[];
    onChange?: (errors: WordError[]) => void;
    onClose: () => void;
    range: {
        from: number;
        fromAyah: number;
        to: number;
        toAyah: number;
    };
    readOnly?: boolean;
    browsing?: boolean;
    context?:string;
}) {
    const [panel, setPanel] = useState<'navigation' | 'search' | 'download' | null>(null);
    const [immersive, setImmersive] = useState(false);
    const embedded = browsing && !immersive;
    const [navigationTab, setNavigationTab] = useState<'surah' | 'juz' | 'hizb' | 'page'>('surah');
    const [query, setQuery] = useState('');
    const [searchResults, setSearchResults] = useState<MushafSearchResult[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchedTerm, setSearchedTerm] = useState('');
    const [jumpPage, setJumpPage] = useState('1');
    const [numberFilter, setNumberFilter] = useState('');
    const [page, setPage] = useState(() => {
        if (!browsing) return 582;
        try { const saved = Number(localStorage.getItem('qc.reading.mushaf.page')); return Number.isInteger(saved) && saved >= 1 && saved <= 604 ? saved : 1; }
        catch { return 1; }
    });
    const [data, setData] = useState<MushafPage>();
    const [failure, setFailure] = useState<{ page: number; message: string }>();
    const [retry, setRetry] = useState(0);
    const [selected, setSelected] = useState<MushafWord>();
    const [note, setNote] = useState('');
    const [details, setDetails] = useState(false);
    const [ready, setReady] = useState(false);
    const [progress, setProgress] = useState<number | null>(null);
    const downloader = useRef<AbortController>();
    const [downloadRange, setDownloadRange] = useState<MushafDownloadRange>();
    const [downloadFailure, setDownloadFailure] = useState('');
    const [offlineBytes, setOfflineBytes] = useState<number>();
    const [sectionKind, setSectionKind] = useState<'juz' | 'hizb'>('juz');
    const [sectionNumber, setSectionNumber] = useState(1);
    const swipeStart = useRef<{ x: number; y: number } | null>(null);
    const suppressWordClickUntil = useRef(0);
    const storageRefresh = progress === null ? null : Capacitor.isNativePlatform() ? Math.floor(progress / 10) : 0;
    useEffect(() => {
        let active = true;
        void pendingMushafDownload().then(saved => {
            if (active && !downloader.current && saved) setDownloadRange(current => current ?? saved);
        }).catch(() => {});
        return () => {
            active = false;
            downloader.current?.abort();
            downloader.current = undefined;
        };
    }, []);
    useEffect(() => {
        if (panel !== 'download') return;
        let active = true;
        void mushafOfflineBytes().then(bytes => {
            if (active) setOfflineBytes(bytes);
        }).catch(() => {});
        return () => { active = false; };
    }, [panel, ready, storageRefresh]);
    useEffect(() => { let active = true; setReady(false); setFailure(undefined); Promise.all([loadMushafPage(page), loadMushafFont(page)]).then(([p]) => { if (active) {
        setData(p);
        setReady(true);
    } }).catch(e => active && setFailure({ page, message: e.message })); return () => { active = false; }; }, [page, browsing, retry]);
    useEffect(() => { if (browsing) return; let active = true; mushafAsset('/mushaf/verse-pages.json').then(r => r.json()).then(p => active && setPage(p[range.from + ':' + range.fromAyah] ?? 582)).catch(() => { }); return () => { active = false; }; }, [range.from, range.fromAyah, browsing]);
    useEffect(() => { if (browsing) { try { localStorage.setItem('qc.reading.mushaf.page', String(page)); } catch { /* Reading remains available without storage. */ } } }, [page, browsing]);
    useEffect(() => { const listener = (e: KeyboardEvent) => { if (e.key === 'Escape') {
        if (panel)
            setPanel(null);
        else if (selected)
            setSelected(undefined);
        else if (immersive)
            setImmersive(false);
        else if (!browsing)
            onClose();
    } }; window.addEventListener('keydown', listener); return () => window.removeEventListener('keydown', listener); }, [panel, selected, immersive, browsing, onClose]);
    const inside = (w: MushafWord) => w.kind === 'word' && w.surah * 1000 + w.ayah >= range.from * 1000 + range.fromAyah && w.surah * 1000 + w.ayah <= range.to * 1000 + range.toAyah;
    const types = rules.types.filter(t => t.enabled && t.mode !== 'counter');
    const chosen = errors.filter(e => e.wordId === selected?.id);
    const mark = (typeId: string) => { if (!selected)
        return; onChange?.([...errors, { id: crypto.randomUUID(), wordId: selected.id, typeId, note: note || undefined }]); setSelected(undefined); setNote(''); };
    const goPage = (target: number) => { if (Number.isInteger(target) && target >= 1 && target <= 604) { setPage(target); setPanel(null); } };
    const finishSwipe = (x: number, y: number) => {
        const start = swipeStart.current;
        swipeStart.current = null;
        if (!start || selected || panel) return;
        const horizontal = x - start.x;
        const vertical = y - start.y;
        if (Math.abs(horizontal) < 65 || Math.abs(horizontal) < Math.abs(vertical) * 1.35) return;
        suppressWordClickUntil.current = Date.now() + 500;
        setPage(current => Math.min(604, Math.max(1, current + (horizontal > 0 ? 1 : -1))));
    };
    const searchQuran = async () => {
        if (searching) return;
        const term = normalizeMushafSearch(query);
        if (term.length < 2) { toast.error('اكتب حرفين على الأقل للبحث'); return; }
        setSearching(true);
        setSearchResults([]);
        setSearchedTerm('');
        try {
            setSearchResults(await searchMushaf(term));
            setSearchedTerm(term);
        } catch {
            toast.error('تعذر فتح فهرس البحث في المصحف. أعد المحاولة.');
        } finally {
            setSearching(false);
        }
    };
    const go = async (surah: number, ayah: number) => { try {
        const response = await mushafAsset('/mushaf/verse-pages.json');
        const index = await response.json();
        setPage(index[surah + ':' + ayah] ?? page);
    }
    catch {
        toast.error('تعذر فتح فهرس المصحف');
    } };
    const beginDownload = async (target: MushafDownloadRange) => {
        if (downloader.current) return;
        const controller = new AbortController();
        downloader.current = controller;
        setDownloadRange(target);
        setDownloadFailure('');
        setProgress(0);
        try {
            await downloadMushaf(setProgress, controller.signal, target);
            if (!controller.signal.aborted) {
                setDownloadRange(undefined);
                toast.success('الصفحات المحددة جاهزة دون اتصال');
            }
        } catch (error) {
            if (!controller.signal.aborted) {
                setDownloadFailure(error instanceof Error ? error.message : 'تعذر إكمال التحميل.');
            }
        } finally {
            if (downloader.current === controller) {
                downloader.current = undefined;
                setProgress(null);
            }
        }
    };
    const sectionPages = sectionKind === 'juz' ? juzPages : hizbPages;
    const downloadTotal = downloadRange ? downloadRange.last - downloadRange.first + 1 : 0;
    const downloadPercent = progress === null || !downloadTotal ? 0 : Math.floor(progress * 100 / downloadTotal);
    const reader = <div data-app-modal={embedded ? undefined : true} className={'mushaf-overlay mushaf-reading-mode' + (embedded ? ' mushaf-embedded' : browsing ? '' : ' mushaf-session-mode')} dir="rtl" role={embedded ? 'region' : 'dialog'} aria-modal={embedded ? undefined : true} aria-label={browsing ? 'المصحف الشريف' : readOnly ? 'أخطاء التسميع المحفوظة' : 'الأخطاء على المصحف'}>
 <header className="mushaf-toolbar">{!browsing && <button type="button" className="mushaf-icon-action" onClick={onClose} aria-label={browsing ? 'العودة للرئيسية' : readOnly ? 'إغلاق' : 'إنهاء والعودة للتسميع'} title="إغلاق المصحف"><IconX size={20}/></button>}<div className="mushaf-toolbar-title"><button type="button" className="mushaf-surah-trigger" onClick={() => { setNavigationTab('surah'); setPanel('navigation'); }}><IconBook size={17}/><span>{SURAHS.find(s => s.number === data?.words.find(w => w.kind === 'word')?.surah)?.name ?? 'المصحف الشريف'}</span><IconChevronDown size={15}/></button><small>الصفحة {page} من 604</small></div><div className="mushaf-toolbar-actions"><button type="button" className="mushaf-icon-action" onClick={() => setPanel('download')} aria-label="حفظ المصحف دون نت" title="حفظ المصحف دون نت"><IconDownload size={20}/></button>{browsing && <button type="button" className="mushaf-icon-action" aria-pressed={immersive} aria-label={immersive ? 'إنهاء ملء الشاشة' : 'ملء الشاشة'} onClick={() => setImmersive(value => !value)}><svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={immersive ? 'M4 9h5V4m6 0v5h5M4 15h5v5m6 0v-5h5' : 'M9 4H4v5m11-5h5v5M4 15v5h5m11-5v5h-5'} /></svg></button>}<button type="button" className="mushaf-icon-action" onClick={() => setPanel('search')} aria-label="البحث في المصحف" title="البحث"><IconSearch size={20}/></button><button type="button" className="mushaf-icon-action" onClick={() => { setNavigationTab('surah'); setPanel('navigation'); }} aria-label="فهرس المصحف" title="الفهرس"><IconMenu size={20}/></button></div></header>
 <div className="mushaf-page-progress" role="progressbar" aria-label="تقدم صفحات المصحف" aria-valuemin={1} aria-valuemax={604} aria-valuenow={page}><span style={{ width: `${page / 604 * 100}%` }}/></div>
 {panel && panel !== 'download' && <div className="mushaf-panel-backdrop" onClick={() => setPanel(null)}><section className="mushaf-panel" role="dialog" aria-label={panel === 'search' ? 'البحث في القرآن' : 'التنقل في المصحف'} onClick={e => e.stopPropagation()}><header><h2>{panel === 'search' ? 'البحث في القرآن' : 'التنقل في المصحف'}</h2><button type="button" onClick={() => setPanel(null)} aria-label="إغلاق القائمة"><IconX size={20}/></button></header>
 {panel === 'navigation' ? <><div className="mushaf-panel-tabs">{(['surah','juz','hizb','page'] as const).map((tab,i) => <button key={tab} className={navigationTab === tab ? 'active' : ''} onClick={() => { setNavigationTab(tab); setNumberFilter(''); }}>{['السورة','الجزء','الحزب','الصفحة'][i]}</button>)}</div>
 {navigationTab === 'surah' ? <><input className="mushaf-panel-input" placeholder="ابحث عن سورة..." value={query} onChange={e => setQuery(e.target.value)}/><div className="mushaf-panel-list">{SURAHS.filter(s => s.name.includes(query.trim()) || String(s.number) === query.trim()).map(s => <button key={s.number} onClick={() => { setPanel(null); void go(s.number,1); }}><span className="mushaf-number">{s.number}</span><span><strong>سورة {s.name}</strong><small>{s.ayahs} آية</small></span><span>‹</span></button>)}</div></> : navigationTab === 'page' ? <div className="mushaf-jump"><label htmlFor="mushaf-jump-page">رقم الصفحة (1–604)</label><input id="mushaf-jump-page" type="number" min={1} max={604} value={jumpPage} onChange={e => setJumpPage(e.target.value)}/><button onClick={() => goPage(Number(jumpPage))}>الانتقال إلى الصفحة</button></div> : <><label className="sr-only" htmlFor="mushaf-number-filter">{navigationTab==='juz'?'رقم الجزء':'رقم الحزب'}</label><input id="mushaf-number-filter" className="mushaf-panel-input" inputMode="numeric" placeholder={navigationTab==='juz'?'ابحث برقم الجزء':'ابحث برقم الحزب'} value={numberFilter} onChange={event=>setNumberFilter(event.target.value)}/><div className="mushaf-panel-list">{Array.from({length:navigationTab==='juz'?30:60},(_,i)=>i+1).filter(n=>String(n).startsWith(numberFilter.trim().replace(/[٠-٩]/g,digit=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit))))).map(n=><button key={n} onClick={() => goPage((navigationTab==='juz' ? juzPages : hizbPages)[n-1])}><span className="mushaf-number">{n}</span><strong>{navigationTab==='juz'?'الجزء':'الحزب'} {n}</strong><span>‹</span></button>)}</div></>}</> : <><input className="mushaf-panel-input" placeholder="ابحث عن كلمة أو عبارة من القرآن..." value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => { if(e.key==='Enter') void searchQuran(); }}/><button className="mushaf-search-button" disabled={searching} onClick={() => void searchQuran()}>{searching ? 'جارٍ البحث في المصحف…' : 'بحث في الآيات'}</button><div className="mushaf-panel-list">{searchResults.map((r,i)=><button key={i} onClick={() => goPage(r.page)}><span className="mushaf-result"><strong>{r.text}</strong><small>سورة {SURAHS.find(s=>s.number===r.surah)?.name} · الآية {r.ayah} · الصفحة {r.page}</small></span><span>‹</span></button>)}{!searching && query && searchResults.length===0 && <p className="mushaf-empty" role="status">{searchedTerm === normalizeMushafSearch(query) ? 'لا توجد نتائج لهذه العبارة.' : 'اكتب عبارة ثم اضغط بحث لعرض النتائج.'}</p>}</div></>}
 </section></div>}
 {panel === 'download' && <div className="mushaf-panel-backdrop" onClick={() => setPanel(null)}>
    <section className="mushaf-panel" role="dialog" aria-label="حفظ المصحف دون نت" onClick={e => e.stopPropagation()}>
        <header><h2>حفظ المصحف دون نت</h2><button type="button" onClick={() => setPanel(null)} aria-label="إغلاق القائمة"><IconX size={20}/></button></header>
        <div className="space-y-3 p-4">
            {offlineBytes !== undefined && <p>مساحة التنزيلات على الجهاز {new Intl.NumberFormat('ar-SA', { maximumFractionDigits: 2 }).format(offlineBytes / 1_000_000)} MB</p>}
            {progress !== null ? <>
                <progress className="w-full" value={progress} max={downloadTotal} aria-label="تقدم التحميل"/>
                <p role="status">{downloadPercent}% · {progress} من {downloadTotal} صفحة</p>
                <Button variant="secondary" onClick={() => downloader.current?.abort()}>إيقاف التحميل</Button>
            </> : <>
                {downloadFailure && <p role="alert">{downloadFailure}</p>}
                {downloadRange && <Button variant="secondary" onClick={() => void beginDownload(downloadRange)}>
                    {downloadFailure ? 'إعادة محاولة التحميل' : 'استكمال التحميل'} ({downloadRange.first}–{downloadRange.last})
                </Button>}
                <Button onClick={() => void beginDownload(fullMushafRange)}>تحميل المصحف كاملاً للعمل بدون نت</Button>
                <div className="flex flex-wrap items-center gap-2">
                    <select aria-label="نوع القسم" value={sectionKind} onChange={e => {
                        setSectionKind(e.target.value === 'juz' ? 'juz' : 'hizb');
                        setSectionNumber(1);
                    }}>
                        <option value="juz">الجزء</option><option value="hizb">الحزب</option>
                    </select>
                    <select aria-label="رقم الجزء أو الحزب" value={sectionNumber} onChange={e => setSectionNumber(Number(e.target.value))}>
                        {sectionPages.map((firstPage, i) => <option key={firstPage} value={i + 1}>{i + 1}</option>)}
                    </select>
                    <Button variant="secondary" onClick={() => void beginDownload({
                        first: sectionPages[sectionNumber - 1],
                        // Include the boundary page when the next section begins mid-page.
                        last: sectionPages[sectionNumber] ?? 604,
                    })}>تحميل {sectionKind === 'juz' ? 'الجزء' : 'الحزب'} المحدد</Button>
                </div>
            </>}
        </div>
    </section>
 </div>}
 <div className="mushaf-main" onPointerDown={e => { if (e.isPrimary && e.pointerType !== 'touch') swipeStart.current = { x: e.clientX, y: e.clientY }; }} onPointerUp={e => { if (e.isPrimary && e.pointerType !== 'touch') finishSwipe(e.clientX, e.clientY); }} onPointerCancel={() => { swipeStart.current = null; }} onTouchStart={e => { const touch = e.touches[0]; if (touch) swipeStart.current = { x: touch.clientX, y: touch.clientY }; }} onTouchEnd={e => { const touch = e.changedTouches[0]; if (touch) finishSwipe(touch.clientX, touch.clientY); }} onTouchCancel={() => { swipeStart.current = null; }}>{failure?.page === page ? <div className="space-y-3 p-8 text-center"><p role="alert">{failure.message}</p><Button onClick={() => { setFailure(undefined); setRetry(value => value + 1); }}>إعادة المحاولة</Button></div> : !ready || data?.page !== page ? <div className="p-10 text-center" role="status"><progress aria-label="تحميل صفحة المصحف"/><p>جارٍ تحميل صفحة المصحف…</p></div> : <article className="mushaf-paper" aria-label={'صفحة ' + page}>
 <div className="mushaf-page-heading"><span>سورة {SURAHS.find(s => s.number === data?.words.find(w => w.kind === 'word')?.surah)?.name}</span><span>صفحة {page}</span></div>
 {Array.from({ length: 15 }, (_, i) => i + 1).map(line => { const words = data?.words.filter(w => w.line === line) ?? []; const layout = data?.lines?.find(l => l.number === line); if (!words.length)
            return <div key={line} className="mushaf-line mushaf-decoration">{layout?.type === 'surah' ? 'سورة ' + SURAHS.find(s => s.number === layout.surah)?.name : layout?.type === 'bismillah' ? 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ' : ''}</div>; return <div key={line} className="mushaf-line" style={{ fontFamily: 'MushafPage' + page,justifyContent:layout?.centered?'center':'space-between',gap:layout?.centered?'0.2em':undefined }}>{words.map(w => { const marked = errors.filter(e => e.wordId === w.id); const category = rules.types.find(t => t.id === marked.at(-1)?.typeId)?.category; return <button key={w.id} type="button" aria-label={w.text + '، آية ' + w.ayah + (marked.length ? '، ' + marked.length + ' أخطاء' : '')} title={w.text} disabled={browsing || w.kind !== 'word' || (!readOnly && !inside(w))} className={'mushaf-word ' + (inside(w) ? 'in-range ' : '') + (category ? 'marked-' + category : '')} onClick={() => { if (Date.now() < suppressWordClickUntil.current) return; setSelected(w); setNote(marked[0]?.note ?? ''); }}><span>{w.glyph}</span></button>; })}</div>; })}
 <footer className="mushaf-paper-footer">۞ <span>{page}</span> ۞</footer></article>}
 </div>{embedded && <div className="mushaf-embedded-pages" aria-label="التنقل بين الصفحات">
    <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => goPage(page - 1)}>الصفحة السابقة</Button>
    <Button size="sm" variant="secondary" disabled={page >= 604} onClick={() => goPage(page + 1)}>الصفحة التالية</Button>
 </div>}{!browsing && <footer className="mushaf-footer"><Button variant="secondary" onClick={() => setDetails(!details)}>تفاصيل الأخطاء ({errors.length})</Button>{!readOnly && <Button variant="secondary" disabled={!errors.length} onClick={() => onChange?.(errors.slice(0, -1))}>تراجع</Button>}</footer>}
 {details && <section className="mushaf-details">{context && <p className="mb-2 text-sm">{context}</p>}<h2 className="font-bold">الأخطاء المسجلة</h2>{!errors.length && <p>لم تسجل أخطاء على الكلمات</p>}{errors.map(e => <div key={e.id} className="flex flex-wrap items-center gap-3 border-b py-3"><span>{e.wordId} · {rules.types.find(t => t.id === e.typeId)?.label} · خصم {(e as WordError & {penalty?:number}).penalty??rules.types.find(t=>t.id===e.typeId)?.penalty??0}</span><span>{e.note}</span>{!readOnly && <Button size="sm" variant="secondary" onClick={() => onChange?.(errors.filter(x => x.id !== e.id))}>حذف</Button>}</div>)}</section>}
 {selected && <div className="mushaf-sheet-backdrop" onClick={() => setSelected(undefined)}><section className="mushaf-sheet" role="dialog" aria-label="نوع الخطأ" onClick={e => e.stopPropagation()}><header className="flex items-center justify-between"><h2 className="text-xl font-bold">{selected.text}</h2><Button variant="secondary" onClick={() => setSelected(undefined)}>إغلاق</Button></header><p className="my-2 text-xs text-slate-500">سورة {SURAHS.find(s => s.number === selected.surah)?.name} · آية {selected.ayah}</p>
 {!readOnly && <><Input label="ملاحظة اختيارية" value={note} onChange={e => setNote(e.target.value)}/><div className="mt-3 grid grid-cols-2 gap-2">{types.map(t => <button key={t.id} className={'mushaf-error-option option-' + t.category} onClick={() => mark(t.id)}>{t.label}<small className="block">خصم {t.penalty}{t.freeFirst ? ' · أول مرة دون خصم' : ''}</small></button>)}</div>{!types.length && <p>لم تفعّل الإدارة أنواع أخطاء على المصحف.</p>}</>}
 {chosen.map(e => <div key={e.id} className="mt-3 rounded-lg bg-slate-50 p-3"><p>{rules.types.find(t => t.id === e.typeId)?.label} · {e.note}</p>{!readOnly && <div className="flex gap-2"><Button size="sm" variant="secondary" onClick={() => { onChange?.(errors.map(x => x.id === e.id ? { ...x, note } : x)); setSelected(undefined); }}>حفظ الملاحظة</Button><Button size="sm" variant="secondary" onClick={() => { onChange?.(errors.filter(x => x.id !== e.id)); setSelected(undefined); }}>حذف الخطأ</Button></div>}</div>)}
 </section></div>}</div>;
    return embedded ? reader : createPortal(reader, document.body);
}
