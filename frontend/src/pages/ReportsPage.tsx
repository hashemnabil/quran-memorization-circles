import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, apiError } from '@/lib/api';
import { localReport } from '@/lib/local-analytics';
import { exportLocalWorkbook } from '@/lib/local-xlsx';
import { exportLocalPdf } from '@/lib/local-pdf';
import { RECITATION_TYPE_LABELS } from '@/lib/labels';
import { saveDeviceFile } from '@/lib/save-device-file';
import { useAuthStore } from '@/store/auth';
import { Button, Card, PageHeader, Select, StatCard } from '@/components/ui';
import { IconClipboard } from '@/components/ui/Icons';

type ReportType = 'attendance'|'recitations'|'exams'|'student'|'circles'|'students'|'courses'|'courseStudents'|'courseAttendance';
type ReportData = { type: ReportType; rows?: Record<string, unknown>[]; student?: Record<string,unknown>; attendance?: Record<string,unknown>[]; recitations?: Record<string,unknown>[]; exams?: Record<string,unknown>[]; stats: Record<string,number> };
const formatReportValue = (value: unknown): string => {
 if (value === null || value === undefined || value === '') return '—';
 if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)) {
  const [year, month, day] = value.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
 }
 return String(value);
};
const reports: {id:ReportType;title:string;description:string}[] = [
 {id:'attendance',title:'الحضور والغياب',description:'متابعة الحضور والغياب بعذر أو دون عذر'},
 {id:'recitations',title:'التسميع اليومي',description:'مقدار التسميع والتقييم والأخطاء والنقاط'},
 {id:'exams',title:'الاختبارات والنتائج',description:'الاختبارات المجدولة والدرجات والنتائج'},
 {id:'student',title:'الملف الشامل للطالب',description:'بيانات الطالب وسجل الحضور والتسميع والاختبارات'},
 {id:'circles',title:'إحصائية الحلقات والمحفظين',description:'أعداد الطلاب وسجلات الحضور والتسميع والمحفظون المسندون'},
 {id:'students',title:'سجل الطلاب',description:'كل الطلاب مع رقم الهوية وتاريخ الميلاد وتصدير Excel'},
 {id:'courses',title:'حلقات الدورات',description:'قائمة الدورات والمحاضرين وأعداد المسجلين والحضور'},
 {id:'courseStudents',title:'طلاب الدورات',description:'تصدير المسجلين في دورة محددة وبياناتهم الأساسية'},
 {id:'courseAttendance',title:'حضور وغياب الدورات',description:'سجل حضور وغياب الطلاب في دورة محددة حسب التاريخ'},
];
export default function ReportsPage({ preset, showTypes = true }: { preset?: string; showTypes?: boolean }) {
 const user=useAuthStore(s=>s.user);
 const location=useLocation();
 const [searchParams]=useSearchParams();
 const documentSlug = preset ?? (location.pathname.startsWith('/documents/') ? location.pathname.split('/').filter(Boolean).at(-1) : undefined);
 const documentConfig: Record<string,{type:ReportType;title:string;status?:string;track?:string}> = {
  attendance:{type:'attendance',title:'تقرير الحضور والغياب'}, recitations:{type:'recitations',title:'تقرير التسميع اليومي'}, exams:{type:'exams',title:'تقرير الاختبارات والنتائج'}, student:{type:'student',title:'الملف الشامل للطالب'}, circles:{type:'circles',title:'إحصائية الحلقات والمحفظين'}, students:{type:'students',title:'سجل الطلاب'}, 'memorization-students':{type:'students',title:'سجل طلاب التحفيظ',track:'CIRCLE'}, 'activity-students':{type:'students',title:'سجل طلاب النشاط',status:'ACTIVITY'}, 'suspended-students':{type:'students',title:'سجل طلاب المفصولين',status:'SUSPENDED'}, 'course-students':{type:'courseStudents',title:'سجل طلاب الدورات'}, courses:{type:'courses',title:'حلقات الدورات'}, 'course-attendance':{type:'courseAttendance',title:'حضور وغياب الدورات'}
 };
 const documentPage=documentSlug?documentConfig[documentSlug]:undefined;
 const initialType=searchParams.get('type') as ReportType | null;
 const validTypes: ReportType[]=['attendance','recitations','exams','student','circles','students','courses','courseStudents','courseAttendance'];
 const [type,setType]=useState<ReportType>(documentPage?.type ?? (initialType && validTypes.includes(initialType)?initialType:'attendance'));
 useEffect(()=>{if(documentPage){setType(documentPage.type);setStatus(documentPage.status??'');setTrack(documentPage.track??'');}},[location.pathname]);
 const [from,setFrom]=useState('');
 const [to,setTo]=useState('');
 const [circleId,setCircleId]=useState('');
 const [courseId,setCourseId]=useState('');
 const [teacherId,setTeacherId]=useState('');
 const [studentId,setStudentId]=useState('');
 const [search,setSearch]=useState('');
 const [status,setStatus]=useState(documentPage?.status ?? searchParams.get('status') ?? '');
 const [track,setTrack]=useState(documentPage?.track ?? searchParams.get('track') ?? '');
 const [evaluation,setEvaluation]=useState('');
 const [refresh,setRefresh]=useState(0);
 const [exporting,setExporting]=useState(false);
 const [aggregatePdf,setAggregatePdf]=useState(false);
 const {data:circles=[]}=useQuery({queryKey:['reports','circles-options'],queryFn:async()=> (await api.get<any[]>('/circles/options')).data});
 const {data:courseResponse,isLoading:coursesLoading,isError:coursesIsError,error:coursesQueryError,refetch:refetchCourses}=useQuery({queryKey:['reports','courses-options'],queryFn:async()=> (await api.get<any>('/courses',{params:{limit:200}})).data, retry:1});
 const courses=(courseResponse?.data??courseResponse??[]) as any[];
 const coursesErrorMessage=apiError(coursesQueryError,'تعذّر تحميل قائمة الدورات.');
 const {data:students}=useQuery({queryKey:['reports','students'],queryFn:async()=> (await api.get<any>('/students',{params:{limit:100}})).data});
 const {data:teachers}=useQuery({queryKey:['reports','teachers'],queryFn:async()=> (await api.get<any>('/teachers',{params:{limit:100}})).data,enabled:(user?.role === 'ADMIN' || user?.role === 'FOUNDER')||user?.role==='SUPERVISOR'});
 const params=useMemo(()=>({type,from:from||undefined,to:to||undefined,circleId:circleId||undefined,courseId:courseId||undefined,teacherId:teacherId||undefined,studentId:studentId||undefined,search:search||undefined,status:status||undefined,track:track||undefined,evaluation:evaluation||undefined,_refresh:refresh}),[type,from,to,circleId,courseId,teacherId,studentId,search,status,track,evaluation,refresh]);
 const {data,isLoading,isError,error}=useQuery<ReportData>({queryKey:['reports',params],queryFn:async()=>{try{return (await api.get('/reports',{params})).data;}catch(error){return localReport(params);}}, enabled:(type!=='student'||!!studentId)&&(!['courseStudents','courseAttendance'].includes(type)||!!courseId)});
 const reportError=(()=>{const err=error as {response?:{status?:number;data?:{message?:string|string[]}};message?:string}|null; const message=err?.response?.data?.message; if(Array.isArray(message)) return message.join('، '); if(message) return message; if(err?.response?.status) return `فشل تحميل التقرير (HTTP ${err.response.status}).`; return 'تعذّر الاتصال بالخادم. تحقق من الاتصال وحاول مجددًا.';})();
 const statLabels: Record<string,string> = { total:'إجمالي السجلات', present:'الحضور', absent:'الغياب', excused:'الغياب بعذر', pages:'مجموع الصفحات', points:'مجموع النقاط', students:'عدد الطلاب', passed:'ناجح', failed:'راسب', average:'متوسط العلامات', circles:'عدد الحلقات', attendance:'سجلات الحضور', recitations:'سجلات التسميع', exams:'الاختبارات', active:'منتظمون', suspended:'موقوفون', activity:'برنامج النشاط' };
 const statEntries=Object.entries(data?.stats??{}).map(([key,value])=>[statLabels[key]??key,value] as [string,number]);
 const rows: Record<string, unknown>[] = type==='student' ? (data?.attendance??[]).map(r=>({المجموعة:'الحضور',...r})).concat((data?.recitations??[]).map(r=>({المجموعة:'التسميع',...r})),(data?.exams??[]).map(r=>({المجموعة:'الاختبارات',...r}))) : (data?.rows??[]);
 const fieldLabels: Record<string,string> = {date:'التاريخ',circle:'الحلقة',status:'الحالة',note:'ملاحظة',teacher:'اسم الشيخ',type:'نوع التسميع',from:'من سورة وآية',to:'إلى سورة وآية',pages:'عدد الصفحات',verses:'عدد الآيات',points:'النقاط',evaluation:'التقييم',section:'المقرر',examiner:'الممتحن',score:'العلامة',result:'النتيجة'};
 const valueLabels: Record<string,string> = {...RECITATION_TYPE_LABELS,PRESENT:'حاضر',ABSENT:'غائب',EXCUSED:'غائب بعذر',PASSED:'ناجح',FAILED:'راسب',SCHEDULED:'مجدول',COMPLETED:'مكتمل',CANCELLED:'ملغى',MEMORIZATION:'حفظ',REVISION:'مراجعة',EXCELLENT:'ممتاز',VERY_GOOD:'جيد جداً',GOOD:'جيد',ACCEPTABLE:'مقبول',UNSATISFACTORY:'غير مرضٍ'};
 const reportRows = rows.map(row=>Object.fromEntries(Object.entries(row).map(([key,value])=>[fieldLabels[key]??key,typeof value==='string'?(valueLabels[value]??value):value])));
 const columns=[...new Set(reportRows.flatMap(Object.keys))];
 const reportTitle = documentPage?.title || (type==='students' && status==='SUSPENDED'?'سجل الطلاب المفصولين':type==='students' && status==='ACTIVITY'?'سجل طلاب النشاط':type==='students' && (track==='CIRCLE'||status==='ACTIVE')?'سجل طلاب التحفيظ':reports.find(r=>r.id===type)?.title) || 'تقرير';
 const exportPdf = async () => {
  setExporting(true);
  try {
   const student = data?.student;
   const selectedCircle = circles.find((c:any)=>c.id===circleId);
   const selectedCourse = courses.find((c:any)=>c.id===courseId);
   const selectedTeacher = ((teachers?.data??teachers??[]) as any[]).find((teacher:any)=>teacher.id===teacherId);
   const isAggregatePdf = aggregatePdf && ['attendance','recitations','exams','circles'].includes(type);
   const studentName = student?.['اسم الطالب'] ?? student?.fullName;
   const teacherNames = student?.['اسم الشيخ'] || [...new Set((data?.recitations??[]).map(r=>r.teacher??r['اسم الشيخ']).filter(Boolean))].join('، ');
   const details: Record<string,unknown> = {
    'الفترة من': from || 'بداية السجلات', 'الفترة إلى': to || 'نهاية السجلات',
    ...(type==='student'?{'اسم الطالب':studentName||'غير محدد','اسم الشيخ':teacherNames||'غير مسند','الحلقة':student?.['الحلقة']??(student?.circle as any)?.name??'غير مسجل','رقم الطالب':student?.['رقم الطالب']??student?.code??'—','تاريخ التسجيل':student?.['تاريخ التسجيل']??student?.enrollmentDate,'ولي الأمر':student?.['ولي الأمر']??student?.guardianName,'هاتف ولي الأمر':student?.['هاتف ولي الأمر']??student?.guardianPhone,'هاتف الطالب':student?.['هاتف الطالب']??student?.phone,'الأجزاء المحفوظة':student?.['الأجزاء المحفوظة']??student?.memorizedParts}:{}),
    ...(selectedCircle?{'الحلقة':selectedCircle.name,'اسم الشيخ':(selectedCircle.teachers||[]).filter((link:any)=>!link.endedAt).map((link:any)=>link.teacher?.user?.fullName||link.teacher?.fullName).filter(Boolean).join('، ')||[...new Set(rows.map(row=>row['اسم الشيخ']||row['المعلم']||row['المعلمون']).filter(Boolean))].join('، ')||'غير مسند'}:{}),
    ...(selectedCourse?{'الدورة':selectedCourse.name}:{}),
    ...(selectedTeacher?{'اسم الشيخ':selectedTeacher.user?.fullName??selectedTeacher.fullName}:{}),
    ...Object.fromEntries(statEntries),
   };
   const pdfRows = isAggregatePdf ? statEntries.map(([label,value])=>({'البيان':label,'القيمة':value})) : reportRows;
   await saveDeviceFile(await exportLocalPdf(reportTitle,pdfRows,{details,aggregate:isAggregatePdf}),reportTitle+(studentName?' - '+studentName:'')+'.pdf');
  } catch { window.alert('تعذر إنشاء PDF على الجهاز'); }
  finally { setExporting(false); }
 };
 const exportReport=async()=>{
  setExporting(true);
  try { await saveDeviceFile(await exportLocalWorkbook(reportRows), (documentPage?.title || reports.find(r=>r.id===type)?.title || 'تقرير') + '.xlsx'); }
  catch { window.alert('تعذر حفظ ملف Excel على الجهاز'); }
  finally { setExporting(false); }
 };
 return <div dir="rtl" className="space-y-6">
  <PageHeader title={documentPage?.title ?? (status==='SUSPENDED'?'سجل طلاب المفصولين':status==='ACTIVITY'?'سجل طلاب النشاط':track==='CIRCLE'?'سجل طلاب التحفيظ':status==='ACTIVE'?'سجل طلاب التحفيظ':'التقارير والمستندات')} subtitle="حدد الفترة من وإلى، ثم صدّر التقرير بجداوله وتفاصيله إلى PDF أو Excel." />
  {showTypes && !documentPage && <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">{reports.map(r=><button key={r.id} onClick={()=>setType(r.id)} className={`rounded-2xl border p-4 text-right transition hover:-translate-y-0.5 hover:shadow-md ${type===r.id?'border-primary-700 bg-primary-50 ring-1 ring-primary-700':'border-slate-200 bg-white'}`}><span className="mb-2 inline-flex rounded-xl bg-primary-100 p-2 text-primary-800"><IconClipboard size={20}/></span><div className="font-bold text-slate-900">{r.title}</div><p className="mt-1 text-sm text-slate-500">{r.description}</p></button>)}</div>}
  <Card><div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
   {<label className="text-sm font-semibold text-slate-700">من تاريخ<input type="date" value={from} onChange={e=>setFrom(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"/></label>}
   {<label className="text-sm font-semibold text-slate-700">إلى تاريخ<input type="date" value={to} onChange={e=>setTo(e.target.value)} className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"/></label>}
   {['attendance','recitations','exams','students','circles'].includes(type)&&<label className="text-sm font-semibold text-slate-700">الحلقة<Select value={circleId} onChange={e=>setCircleId(e.target.value)}><option value="">كل الحلقات المتاحة</option>{circles.map((c:any)=><option key={c.id} value={c.id}>{c.name}</option>)}</Select></label>}
   {['courseStudents','courseAttendance'].includes(type)&&<label className="text-sm font-semibold text-slate-700">الدورة<Select value={courseId} onChange={e=>setCourseId(e.target.value)}><option value="">اختر الدورة</option>{courses.map((c:any)=><option key={c.id} value={c.id}>{c.name}</option>)}</Select>{coursesLoading&&<p className="mt-1 text-xs text-slate-500">جارٍ تحميل الدورات…</p>}{coursesIsError&&<div className="mt-1 text-xs text-red-600">{coursesErrorMessage} <button type="button" className="underline font-semibold" onClick={()=>refetchCourses()}>إعادة المحاولة</button></div>}{!coursesLoading&&!coursesIsError&&courses.length===0&&<p className="mt-1 text-xs text-amber-700">لم يتم العثور على دورات متاحة.</p>}</label>}
      {type==='students'&&<label className="text-sm font-semibold text-slate-700">بحث الطالب<input value={search} onChange={e=>setSearch(e.target.value)} placeholder="الاسم أو رقم الطالب أو الهوية" className="mt-1 w-full rounded-xl border border-slate-300 p-2.5"/></label>}
   {type==='students'&&<label className="text-sm font-semibold text-slate-700">الحالة<Select value={status} onChange={e=>setStatus(e.target.value)}><option value="">كل الحالات</option><option value="ACTIVE">منتظم</option><option value="SUSPENDED">موقوف</option><option value="ACTIVITY">محوّل لبرنامج النشاط</option><option value="GRADUATED">متخرج</option><option value="WITHDRAWN">منسحب</option></Select></label>}
   {type==='students'&&<label className="text-sm font-semibold text-slate-700">التقييم<Select value={evaluation} onChange={e=>setEvaluation(e.target.value)}><option value="">كل التقييمات</option><option value="EXCELLENT">ممتاز</option><option value="VERY_GOOD">جيد جداً</option><option value="GOOD">جيد</option><option value="ACCEPTABLE">مقبول</option><option value="UNSATISFACTORY">غير مرضٍ</option></Select></label>}
   {type==='recitations'&&<label className="text-sm font-semibold text-slate-700">المعلم<Select value={teacherId} onChange={e=>setTeacherId(e.target.value)}><option value="">كل المعلمين</option>{((teachers?.data??teachers??[]) as any[]).map((t:any)=><option key={t.id} value={t.id}>{t.user?.fullName??t.fullName}</option>)}</Select></label>}
   {type==='student'&&<label className="text-sm font-semibold text-slate-700">الطالب<Select value={studentId} onChange={e=>setStudentId(e.target.value)}><option value="">اختر الطالب</option>{((students?.data??[]) as any[]).map((s:any)=><option key={s.id} value={s.id}>{s.fullName}</option>)}</Select></label>}
   <div className="flex flex-wrap items-end gap-2"><Button onClick={()=>setRefresh(v=>v+1)}>تحديث التقرير</Button><Button variant="secondary" onClick={exportReport} disabled={isLoading||isError||(type==='student'&&!studentId)||(['courseStudents','courseAttendance'].includes(type)&&!courseId)}>تصدير Excel</Button><Button variant="secondary" loading={exporting} disabled={isLoading||isError||(type==='student'&&!studentId)||(['courseStudents','courseAttendance'].includes(type)&&!courseId)} onClick={exportPdf}>تصدير PDF</Button></div>
   {['attendance','recitations','exams','circles'].includes(type)&&<label className="flex items-center gap-2 text-sm font-semibold text-slate-700"><input type="checkbox" checked={aggregatePdf} onChange={e=>setAggregatePdf(e.target.checked)}/>تصدير PDF إجمالي دون أسماء الطلاب</label>}
  </div></Card>
  <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{statEntries.map(([key,value])=><StatCard key={key} label={key} value={value}/>)}</div>
  <Card><div className="mb-4 flex items-center justify-between gap-3"><h2 className="font-bold text-slate-900">{documentPage?.title ?? (status==='SUSPENDED'?'سجل طلاب المفصولين':status==='ACTIVITY'?'سجل طلاب النشاط':track==='CIRCLE'?'سجل طلاب التحفيظ':status==='ACTIVE'?'سجل طلاب التحفيظ':reports.find(r=>r.id===type)?.title)}</h2><span className="text-sm text-slate-500">{rows.length} سجل</span></div>
   {isLoading?<p className="p-8 text-center text-slate-500">جارٍ تحميل التقرير…</p>:isError?<p className="p-8 text-center text-red-600">{reportError}</p>:type==='student'&&!studentId?<p className="p-8 text-center text-slate-500">اختر طالبًا لعرض ملفه الشامل.</p>:(['courseStudents','courseAttendance'].includes(type)&&!courseId)?<p className="p-8 text-center text-slate-500">اختر الدورة أولاً لعرض التقرير.</p>:!rows.length?<p className="p-8 text-center text-slate-500">لا توجد نتائج للفلاتر المحددة.</p>:<div className="overflow-x-auto"><table className="min-w-full text-sm"><thead><tr className="bg-slate-50 text-right">{columns.map(c=><th key={c} className="whitespace-nowrap px-4 py-3 font-bold text-slate-600">{formatReportValue(c)}</th>)}</tr></thead><tbody>{reportRows.map((row,i)=><tr key={i} className="border-t border-slate-100">{columns.map(c=><td key={c} className="whitespace-nowrap px-4 py-3 text-slate-700">{formatReportValue(row[c])}</td>)}</tr>)}</tbody></table></div>}
  </Card>
 </div>;
}
