import { notifyWriteSuccess } from '@/lib/write-feedback';
import { ExamResultDialog as ResultModal } from '@/components/ExamResultDialog';
import CommitteesTab, {type Committee} from './CommitteesTab';
import CombinedTab from './CombinedTab';
import { ExamPlanTable } from '@/components/ExamPlanTable';
import { combinedPlan } from '@/lib/combined-plan';
import { useState } from 'react';
import NotificationRecord from '@/components/NotificationRecord';
import { canOpenPath } from '@/config/navigation';
import { Link, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { useDebounce } from '@/hooks/useDebounce';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  LoadingState,
  Modal,
  PageHeader,
  Pagination,
  Select,
  StatCard,
  Tabs,
  Textarea,
  useConfirm,
} from '@/components/ui';
import { IconAward, IconCalendar, IconCheck, IconClock, IconPlus, IconX } from '@/components/ui/Icons';
import {
  EVALUATION_COLORS,
  EVALUATION_LABELS,
  EXAM_REQUEST_STATUS_COLORS,
  EXAM_REQUEST_STATUS_LABELS,
  EXAM_STATUS_COLORS,
  EXAM_STATUS_LABELS,
  describeExamSections,
  scoreEvaluation,
} from '@/lib/labels';
import { formatDateShort, formatDateTime, toInputDateTime } from '@/lib/format';
import type { Exam, ExamEligibility, ExamRequest, PaginatedResponse, Student } from '@/types';
import { ExamProgressionTable } from './ExamProgressionTable';
import { exportLocalPdf } from '@/lib/local-pdf';
import { exportLocalWorkbook } from '@/lib/local-xlsx';
import { saveDeviceFile } from '@/lib/save-device-file';

interface ExamStats {
  pendingRequests: number;
  scheduled: number;
  completed: number;
  passed: number;
  failed: number;
  passRate: number;
}

function ExamStudentName({ student }: { student: { id: string; fullName: string } }) {
  const role = useAuthStore(state => state.user?.role);
  const path = `/students/${student.id}`;
  return role && canOpenPath(role, path)
    ? <Link to={path} className="font-bold text-slate-800 hover:text-primary-700">{student.fullName}</Link>
    : <span className="font-bold text-slate-800">{student.fullName}</span>;
}

/** Show the exact sections selected in a request, especially combined requests. */
function describeRequest(r: ExamRequest): string {
  if(r.combinedStage)return combinedPlan().find(row=>row.code===r.combinedStage)?.label||'مجتمعة';
  const parts: string[] = [];
  if (r.requestedHizb != null) parts.push(`حزب ${r.requestedHizb}`);
  if (r.requestedJuz != null) parts.push(`جزء ${r.requestedJuz}`);
  if (r.requestedCombined != null) parts.push(`مجتمعة ${r.requestedCombined}`);
  if (parts.length) return parts.join(' + ');

  const selectedSections = r.sections?.map((entry) => entry.section.name).filter(Boolean) ?? [];
  if (selectedSections.length > 1) {
    return `اختبار مجمّع: ${selectedSections.join('، ')}`;
  }
  if (selectedSections.length === 1) return selectedSections[0];
  return describeExamSections(r.section, r.sections);
}

// ============================================================================
// PAGE
// ============================================================================

export default function ExamsPage() {
  const location = useLocation();
  const requestStudent = (location.state as { requestStudent?: Student } | null)?.requestStudent ?? null;
  const user = useAuthStore((s) => s.user)!;
  const canManage = (user.role === 'ADMIN' || user.role === 'FOUNDER');
  const canRequest = ['ADMIN', 'SUPERVISOR', 'TEACHER'].includes(user.role);

  const [tab, setTab] = useState<'requests' | 'scheduled' | 'history' | 'progression' | 'combined' | 'committees'>(user.role === 'TEACHER' || location.search.includes('tab=committees') ? 'committees' : 'requests');
  const [assignmentCommittee, setAssignmentCommittee] = useState<string>();
  const [creating, setCreating] = useState(!!requestStudent);
  const [progressSearch, setProgressSearch] = useState('');
  const debouncedProgressSearch = useDebounce(progressSearch);
  const [progressStudent, setProgressStudent] = useState<Student | null>(null);
  const progressStudents = useQuery({
    queryKey: ['exams', 'progress-students', debouncedProgressSearch],
    enabled: tab === 'progression' && debouncedProgressSearch.trim().length > 0 && !progressStudent,
    queryFn: async () => (await api.get<PaginatedResponse<Student>>('/students', { params: { search: debouncedProgressSearch, limit: 8 } })).data,
  });
  const progressEligibility = useQuery({
    queryKey: ['exams', 'eligibility', progressStudent?.id],
    enabled: tab === 'progression' && !!progressStudent,
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${progressStudent!.id}`)).data,
  });
  const progressExams = useQuery({
    queryKey: ['exams', 'progression-history', progressStudent?.id],
    enabled: tab === 'progression' && !!progressStudent,
    queryFn: async () => (await api.get<PaginatedResponse<Exam>>('/exams', { params: { studentId: progressStudent!.id, limit: 100 } })).data,
  });

  const stats = useQuery({
    queryKey: ['exams', 'stats'],
    queryFn: async () => (await api.get<ExamStats>('/exams/stats')).data,
  });

  return (
    <>
      <PageHeader
        title="الاختبارات"
        subtitle={canManage ? 'جدولة الاختبارات ورصد نتائج الطلاب' : 'متابعة طلبات اختبار الطلاب ونتائجهم'}
      />

      <NotificationRecord />

      <div className="mb-5 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="طلبات بالانتظار" value={stats.data?.pendingRequests ?? 0} icon={<IconClock size={20} />} tone="amber" />
        <StatCard label="اختبارات مجدولة" value={stats.data?.scheduled ?? 0} icon={<IconCalendar size={20} />} tone="sky" />
        <StatCard label="اختبارات مكتملة" value={stats.data?.completed ?? 0} icon={<IconCheck size={20} />} tone="primary" />
        <StatCard label="نسبة النجاح" value={`${stats.data?.passRate ?? 0}%`} icon={<IconAward size={20} />} tone="emerald" />
      </div>

      <Tabs
        tabs={[

          { key: 'scheduled', label: 'الاختبارات المجدولة', badge: stats.data?.scheduled },
          { key: 'history', label: 'سجل الاختبارات' },
          { key: 'combined', label: 'مجتمعة' },
          { key: 'requests', label: 'طلبات الاختبار', badge: stats.data?.pendingRequests },
          { key: 'committees', label: user.role === 'TEACHER' ? 'اختباراتي المسندة' : 'اللجان' },
          { key: 'progression', label: 'تسلسل الأحزاب والأجزاء' },
        ]}
        active={tab}
        onChange={(key) => setTab(key as typeof tab)}
      />

      {tab === 'requests' && <RequestsTab canManage={canManage} assignmentCommittee={assignmentCommittee} />}
      {tab === 'scheduled' && <ExamsTab mode="scheduled" canManage={canManage} />}
      {tab === 'history' && <ExamsTab mode="history" canManage={canManage} />}
      {tab === 'combined' && <CombinedTab canRequest={canRequest}/>}
      {tab === 'committees' && <CommitteesTab onAssign={id => { setAssignmentCommittee(id); setTab('requests'); }} />}
      {tab === 'progression' && (
        <div className="mt-5 space-y-4">
          <Card title="متابعة تسلسل الاختبارات">
            {progressStudent ? (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-sm font-semibold">{progressStudent.fullName} <span className="numeric text-slate-400">{progressStudent.code}</span></div>
                <Button variant="secondary" size="sm" onClick={() => setProgressStudent(null)}>اختيار طالب آخر</Button>
              </div>
            ) : (
              <div>
                <Input label="ابحث عن طالب" placeholder="الاسم أو رقم الطالب" value={progressSearch} onChange={(e) => setProgressSearch(e.target.value)} />
                {progressStudents.data?.data.length ? (
                  <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-100">
                    {progressStudents.data.data.map((s) => <li key={s.id}><button className="w-full px-3 py-2 text-start text-sm hover:bg-slate-50" onClick={() => setProgressStudent(s)}>{s.fullName} <span className="numeric text-xs text-slate-400">{s.code}</span></button></li>)}
                  </ul>
                ) : progressSearch.trim() && !progressStudents.isLoading ? <p className="mt-2 text-xs text-slate-400">لا توجد نتائج</p> : null}
              </div>
            )}
          </Card>
          {progressStudent && <ExamProgressionTable studentId={progressStudent.id} canRequest={canRequest} canEditMilestones={(user.role === 'ADMIN' || user.role === 'FOUNDER')} eligibility={progressEligibility.data} exams={progressExams.data?.data ?? []} loading={progressEligibility.isLoading || progressExams.isLoading} />}
        </div>
      )}

      {creating && <CreateRequestModal initialStudent={requestStudent} onClose={() => setCreating(false)} />}
    </>
  );
}

// ============================================================================
// REQUESTS TAB
// ============================================================================

function RequestsTab({ canManage, assignmentCommittee }: { canManage: boolean; assignmentCommittee?: string }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [status, setStatus] = useState('PENDING');
  const [page, setPage] = useState(1);
  const [scheduling, setScheduling] = useState<ExamRequest[]>([]);
  const [rejecting, setRejecting] = useState<ExamRequest[]>([]);
  const [details, setDetails] = useState<ExamRequest | null>(null);
  const [selected, setSelected] = useState<ExamRequest[]>([]);
  const [search, setSearch] = useState('');
  const [committeeId, setCommitteeId] = useState('');
  const [examType, setExamType] = useState('');
  const [exporting, setExporting] = useState(false);
  const [selectingAll, setSelectingAll] = useState(false);
  const searchText = useDebounce(search);
  const params = { status: status || undefined, search: searchText || undefined,
    committeeId: committeeId || undefined, examType: examType || undefined };
  const committees = useQuery({
    queryKey: ['examCommittees'], enabled: canManage,
    queryFn: async () => (await api.get<Committee[]>('/examCommittees')).data,
  });
  const summary = useQuery({
    queryKey: ['exams', 'requests-summary'], enabled: canManage,
    queryFn: async () => (await api.get<{ total: number; pending: number; accepted: number; rejected: number; completed: number }>('/exams/requests-summary')).data,
  });

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['exams', 'requests', { ...params, page }],
    queryFn: async () =>
      (
        await api.get<PaginatedResponse<ExamRequest>>('/exams/requests', {
          params: { ...params, page, limit: 20 },
        })
      ).data,
  });
  const pending = data?.data.filter(row => row.status === 'PENDING') ?? [];
  const selectedIds = new Set(selected.map(row => row.id));
  const allOnPageSelected = pending.length > 0 && pending.every(row => selectedIds.has(row.id));
  const clearSelection = () => { setSelected([]); setPage(1); };
  const selectAllPending = async () => {
    setSelectingAll(true);
    try {
      const matches: ExamRequest[] = [];
      for (let selectionPage = 1; ; selectionPage++) {
        const result = (await api.get<PaginatedResponse<ExamRequest>>('/exams/requests', {
          params: { ...params, status: 'PENDING', page: selectionPage, limit: 100 },
        })).data;
        matches.push(...result.data);
        if (selectionPage >= result.meta.totalPages) break;
      }
      setSelected(matches);
    } catch (error) { toast.error(apiError(error, 'تعذر تحديد الطلبات')); }
    finally { setSelectingAll(false); }
  };
  const saveExport = async (pdf: boolean) => {
    setExporting(true);
    try {
      const rows: Record<string, unknown>[] = [];
      for (let exportPage = 1; ; exportPage++) {
        const result = (await api.get<PaginatedResponse<ExamRequest>>('/exams/requests', {
          params: { ...params, page: exportPage, limit: 100 },
        })).data;
        rows.push(...result.data.map(row => ({
          الطالب: row.student.fullName, الحلقة: row.student.circle?.name ?? '',
          المحفظ: row.teacher?.user.fullName ?? '', المقرر: describeRequest(row),
          اللجنة: row.preferredCommittee?.number ?? '', الحالة: EXAM_REQUEST_STATUS_LABELS[row.status],
          التاريخ: formatDateShort(row.createdAt),
        })));
        if (exportPage >= result.meta.totalPages) break;
      }
      if (!rows.length) { toast.error('لا توجد طلبات مطابقة للتصدير'); return; }
      await saveDeviceFile(pdf ? await exportLocalPdf('طلبات الاختبارات', rows) : await exportLocalWorkbook(rows),
        pdf ? 'exam-requests.pdf' : 'exam-requests.xlsx');
    } catch (error) { toast.error(apiError(error, 'تعذر تصدير الطلبات')); }
    finally { setExporting(false); }
  };

  const cancel = useMutation({
    mutationFn: (id: string) => api.patch(`/exams/requests/${id}/cancel`),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم إلغاء الطلب');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const onCancel = async (r: ExamRequest) => {
    const ok = await confirm({
      title: 'إلغاء طلب الاختبار',
      message: `هل تريد إلغاء طلب اختبار ${r.student.fullName}؟`,
      confirmLabel: 'إلغاء الطلب',
    });
    if (ok) cancel.mutate(r.id);
  };

  return (
    <>
      {summary.data && <dl className="exam-queue-summary mb-4">
        {([['total', 'إجمالي الطلبات'], ['pending', 'المعلقة'], ['accepted', 'المقبولة'],
          ['rejected', 'المرفوضة'], ['completed', 'المكتملة']] as const).map(([key, label]) =>
          <div key={key}><dt>{label}</dt><dd className="numeric">{summary.data[key]}</dd></div>)}
      </dl>}
      <Card className="mb-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input label="الطالب أو المحفظ أو الحلقة" value={search} disabled={selectingAll} onChange={event => { setSearch(event.target.value); clearSelection(); }} />
          {canManage && <Select label="اللجنة" value={committeeId} disabled={selectingAll} onChange={event => { setCommitteeId(event.target.value); clearSelection(); }}>
            <option value="">كل اللجان</option>
            {committees.data?.map(row => <option key={row.id} value={row.id}>{row.number}</option>)}
          </Select>}
          <Select label="نوع الاختبار" value={examType} disabled={selectingAll} onChange={event => { setExamType(event.target.value); clearSelection(); }}>
            <option value="">كل الأنواع</option><option value="HIZB">حزب</option>
            <option value="JUZ">جزء</option><option value="COMBINED">مجتمعة</option>
          </Select>
          <Select
            label="الحالة"
            value={status}
            disabled={selectingAll}
            onChange={(e) => {
              setStatus(e.target.value);
              clearSelection();
            }}
          >
            <option value="">كل الحالات</option>
            {Object.entries(EXAM_REQUEST_STATUS_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </Select>
        </div>
        {canManage && <div className="mt-4 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" disabled={exporting} onClick={() => void saveExport(false)}>تصدير Excel</Button>
          <Button size="sm" variant="secondary" disabled={exporting} onClick={() => void saveExport(true)}>تصدير PDF</Button>
          {!!pending.length && <Button size="sm" variant="secondary" disabled={selectingAll} onClick={() => {
            const current = new Set(pending.map(row => row.id));
            setSelected(rows => [...rows.filter(row => !current.has(row.id)), ...(allOnPageSelected ? [] : pending)]);
          }}>{allOnPageSelected ? 'إلغاء تحديد الصفحة' : 'تحديد طلبات الصفحة'}</Button>}
          {status === 'PENDING' && (data?.meta.total ?? 0) > pending.length && <Button size="sm" variant="secondary"
            loading={selectingAll} onClick={() => void selectAllPending()}>تحديد كل الطلبات المطابقة</Button>}
          {!!selected.length && <>
            <Button size="sm" disabled={selectingAll} onClick={() => setScheduling(selected)}>قبول وجدولة ({selected.length})</Button>
            <Button size="sm" variant="danger" disabled={selectingAll} onClick={() => setRejecting(selected)}>رفض ({selected.length})</Button>
          </>}
        </div>}
      </Card>

      <Card padded={false}>
        {isLoading ? (
          <LoadingState />
        ) : isError ? (
          <ErrorState message="تعذر تحميل طلبات الاختبار" onRetry={() => refetch()} />
        ) : !data?.data.length ? (
          <EmptyState
            title="لا توجد طلبات اختبار"
            message="لا توجد طلبات مطابقة للتصفية المحددة."
            icon={<IconAward size={24} />}
          />
        ) : (
          <>
            <div className="table-wrap border-0 shadow-none">
              <table className="table exam-queue-table">
                <thead>
                  <tr>
                    <th>الطالب</th>
                    <th>المطلوب</th>
                    <th>المعلم</th>
                    <th>تاريخ الطلب</th>
                    <th>الحالة</th>
                    <th className="text-center">إجراءات</th>
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((r) => (
                    <tr key={r.id}>
                      <td>
                        {canManage && r.status === 'PENDING' && <input type="checkbox"
                          aria-label={`تحديد طلب ${r.student.fullName}`} checked={selectedIds.has(r.id)} disabled={selectingAll}
                          onChange={event => setSelected(rows => event.target.checked ? [...rows, r] : rows.filter(row => row.id !== r.id))} />}
                        <ExamStudentName student={r.student} />
                        <span className="block text-[11px] text-slate-400">{r.student.circle?.name ?? '—'}</span>
                      </td>
                      <td className="text-sm">
                        {describeRequest(r)}
                        {r.preferredCommittee && <span className="block text-xs text-slate-500">اللجنة المطلوبة {r.preferredCommittee.number}</span>}
                        {r.note && <span className="block text-[11px] text-slate-400">{r.note}</span>}
                      </td>
                      <td className="text-sm text-slate-600">{r.teacher?.user.fullName ?? '—'}</td>
                      <td className="numeric text-sm text-slate-500">{formatDateShort(r.createdAt)}</td>
                      <td>
                        <Badge className={EXAM_REQUEST_STATUS_COLORS[r.status]}>{EXAM_REQUEST_STATUS_LABELS[r.status]}</Badge>
                        {r.status === 'REJECTED' && r.reviewNote && (
                          <span className="block text-[11px] text-slate-400">{r.reviewNote}</span>
                        )}
                      </td>
                      <td>
                          <div className="flex flex-wrap justify-center gap-1.5">
                            <Button size="sm" variant="secondary" onClick={() => setDetails(r)}>التفاصيل</Button>
                            {r.status === 'PENDING' && <>
                            {canManage && (
                              <>
                                <Button size="sm" variant="success" icon={<IconCalendar size={14} />} onClick={() => setScheduling([r])}>
                                  جدولة
                                </Button>
                                <Button size="sm" variant="danger" icon={<IconX size={14} />} onClick={() => setRejecting([r])}>
                                  رفض
                                </Button>
                              </>
                            )}
                            {!canManage && (
                              <Button size="sm" variant="secondary" onClick={() => onCancel(r)}>
                                إلغاء الطلب
                              </Button>
                            )}
                            </>}
                          </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} totalPages={data.meta.totalPages} total={data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>

      {!!scheduling.length && <ScheduleModal requests={scheduling} initialCommitteeId={assignmentCommittee} onClose={() => setScheduling([])} onReviewed={() => setSelected([])} />}
      {!!rejecting.length && <RejectModal requests={rejecting} onClose={() => setRejecting([])} onReviewed={() => setSelected([])} />}
      {details && <Modal open title="تفاصيل طلب الاختبار" onClose={() => setDetails(null)}>
        <dl className="exam-committee-details">
          <div><dt>الطالب وسجله</dt><dd><ExamStudentName student={details.student} /></dd></div>
          <div><dt>المقرر</dt><dd>{describeRequest(details)}</dd></div>
          <div><dt>الحالة</dt><dd>{EXAM_REQUEST_STATUS_LABELS[details.status]}</dd></div>
          {details.preferredCommittee && <div><dt>اللجنة المطلوبة</dt><dd>{details.preferredCommittee.number} · {formatDateTime(details.preferredCommittee.heldAt)} · {details.preferredCommittee.location}</dd></div>}
          {details.exam?.scheduledAt && <div><dt>الموعد المعتمد</dt><dd>{formatDateTime(details.exam.scheduledAt)}</dd></div>}
          {details.note && <div><dt>ملاحظات الطلب</dt><dd>{details.note}</dd></div>}
          {details.reviewNote && <div><dt>ملاحظات المراجعة</dt><dd>{details.reviewNote}</dd></div>}
        </dl>
      </Modal>}
    </>
  );
}

// ============================================================================
// EXAMS TAB (scheduled + history)
// ============================================================================

function ExamsTab({ mode, canManage }: { mode: 'scheduled' | 'history'; canManage: boolean }) {
  const canCorrect = useAuthStore(state => (state.user?.role === 'ADMIN' || state.user?.role === 'FOUNDER'));
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [historyStatus, setHistoryStatus] = useState('COMPLETED');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search);
  const [page, setPage] = useState(1);
  const [grading, setGrading] = useState<Exam | null>(null);
  const [editing, setEditing] = useState<Exam | null>(null);

  const status = mode === 'scheduled' ? 'SCHEDULED' : historyStatus;

  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['exams', 'list', { status, page, search: debouncedSearch }],
    queryFn: async () =>
      (
        await api.get<PaginatedResponse<Exam>>('/exams', {
          params: { page, limit: 20, status: status || undefined, search: debouncedSearch || undefined },
        })
      ).data,
  });

  const absent = useMutation({
    mutationFn: (id: string) => api.patch(`/exams/${id}/absent`),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم تسجيل الغياب');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const onAbsent = async (exam: Exam) => {
    const ok = await confirm({
      title: 'تسجيل غياب',
      message: `تسجيل غياب ${exam.student.fullName} عن الاختبار؟`,
      confirmLabel: 'تسجيل الغياب',
    });
    if (ok) absent.mutate(exam.id);
  };

  return (
    <>
      <Card className="mb-5">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Input
            label="بحث"
            placeholder="اسم الطالب أو رقمه"
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
          {mode === 'history' && (
            <Select
              label="الحالة"
              value={historyStatus}
              onChange={(e) => {
                setHistoryStatus(e.target.value);
                setPage(1);
              }}
            >
              <option value="COMPLETED">مكتمل</option>
              <option value="ABSENT">غائب</option>
              <option value="CANCELLED">ملغى</option>
            </Select>
          )}
        </div>
      </Card>

      <Card padded={false}>
        {isLoading ? (
          <LoadingState />
        ) : isError ? (
          <ErrorState message="تعذر تحميل الاختبارات" onRetry={() => refetch()} />
        ) : !data?.data.length ? (
          <EmptyState
            title={mode === 'scheduled' ? 'لا توجد اختبارات مجدولة' : 'لا توجد اختبارات في السجل'}
            message="لا توجد اختبارات مطابقة للتصفية المحددة."
            icon={<IconAward size={24} />}
          />
        ) : (
          <>
            <div className="table-wrap border-0 shadow-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>الطالب</th>
                    <th>المقرر</th>
                    <th>الموعد</th>
                    <th>الممتحن</th>
                    <th>{mode === 'scheduled' ? 'المكان' : 'النتيجة'}</th>
                    <th>الحالة</th>
                    {mode === 'history' && <><th>الأخطاء</th><th>التنبيهات</th><th>الأحكام / 10</th>{canCorrect && <th>تعديل النتيجة</th>}</>}
                    {mode === 'scheduled' && canManage && <th className="text-center">إجراءات</th>}
                  </tr>
                </thead>
                <tbody>
                  {data.data.map((exam) => (
                    <tr key={exam.id}>
                      <td>
                        <ExamStudentName student={exam.student} />
                        <span className="block text-[11px] text-slate-400">{exam.student.circle?.name ?? '—'}</span>
                      </td>
                      <td className="text-sm">{describeExamSections(exam.section, exam.sections)}</td>
                      <td className="numeric text-sm text-slate-600">{formatDateTime(exam.scheduledAt)}</td>
                      <td className="text-sm text-slate-600">{exam.examiner?.fullName ?? '—'}</td>
                      <td className="text-sm">
                        {mode === 'scheduled' ? (
                          exam.location || '—'
                        ) : exam.score != null ? (
                          <>
                            <span className="numeric font-bold">{exam.score}</span>
                            <span className="text-slate-400"> / 100</span>
                            {exam.evaluation && (
                              <Badge className={`ms-2 ${EVALUATION_COLORS[exam.evaluation]}`}>
                                {EVALUATION_LABELS[exam.evaluation]}
                              </Badge>
                            )}
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <Badge className={EXAM_STATUS_COLORS[exam.status]}>{EXAM_STATUS_LABELS[exam.status]}</Badge>
                        {exam.result && (
                          <span className={`block text-[11px] font-bold ${exam.result === 'PASSED' ? 'text-emerald-600' : 'text-red-600'}`}>
                            {exam.result === 'PASSED' ? 'مجتاز' : 'غير مجتاز'}
                          </span>
                        )}
                      </td>
                      {mode === 'history' && <>
                        <td className="numeric">{exam.grading?.mistakes ?? exam.mistakes ?? '—'}</td>
                        <td className="numeric">{exam.grading?.alerts ?? '—'}</td>
                        <td className="numeric">{exam.grading?.tajweed ?? '—'}</td>
                        {canCorrect && <td>{exam.status === 'COMPLETED' && <Button size="sm" variant="secondary" onClick={() => setGrading(exam)}>تعديل العلامة</Button>}</td>}
                      </>}
                      {mode === 'scheduled' && canManage && (
                        <td>
                          <div className="flex justify-center gap-1.5">
                            <Button size="sm" variant="success" icon={<IconCheck size={14} />} onClick={() => setGrading(exam)}>
                              رصد النتيجة
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => setEditing(exam)}>
                              تعديل
                            </Button>
                            <Button size="sm" variant="danger" onClick={() => onAbsent(exam)}>
                              غياب
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <Pagination page={page} totalPages={data.meta.totalPages} total={data.meta.total} onChange={setPage} />
          </>
        )}
      </Card>

      {grading && <ResultModal exam={grading} onClose={() => setGrading(null)} />}
      {editing && <EditExamModal exam={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

// ============================================================================
// MODALS
// ============================================================================

async function reviewRequestBatch(requests: ExamRequest[], action: (request: ExamRequest) => Promise<unknown>) {
  const failed: string[] = [];
  const results: unknown[] = [];
  for (const request of requests) {
    try { results.push(await action(request)); }
    catch (error) { failed.push(`${request.student.fullName}: ${apiError(error)}`); }
  }
  return { failed, results };
}

function ScheduleModal({ requests, onClose, onReviewed, initialCommitteeId }: { requests: ExamRequest[]; onClose: () => void; onReviewed: () => void; initialCommitteeId?: string }) {
  const queryClient = useQueryClient();
  const request = requests[0];
  const bulk = requests.length > 1;
  const [failures, setFailures] = useState<string[]>([]);
  const [examinerId, setExaminerId] = useState('');
  const [notes, setNotes] = useState('');
  const [committeeId,setCommitteeId]=useState(initialCommitteeId ?? (bulk ? '' : request.preferredCommittee?.id ?? ''));
  const committees=useQuery({queryKey:['examCommittees'],queryFn:async()=>(await api.get<Committee[]>('/examCommittees')).data});

  const committee = committees.data?.find(row => row.id === committeeId);
  const scheduledAt = committee?.heldAt;
  const location = committee?.location ?? '';
  const mutation = useMutation({
    mutationFn: async () => {
      const schedule = (row: ExamRequest) => api.post(`/exams/requests/${row.id}/schedule`, {
        committeeId,
        scheduledAt,
        examinerId: examinerId || undefined,
        location: location || undefined,
        notes: notes || undefined,
      });
      return bulk ? reviewRequestBatch(requests, schedule) : { failed: [], results: [await schedule(request)] };
    },
    onSuccess: ({ failed, results }) => {
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      onReviewed();
      if (results.length) notifyWriteSuccess(results, bulk ? `تمت جدولة ${results.length} من الطلبات المحددة` : 'تمت جدولة الاختبار');
      if (failed.length) { setFailures(failed); return; }
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={bulk ? `جدولة ${requests.length} طلبات` : `جدولة اختبار ${request.student.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button loading={mutation.isPending} disabled={!!failures.length || !committeeId || !examinerId || !scheduledAt || committees.isLoading} onClick={() => mutation.mutate()}>
            جدولة
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {!bulk && <p className="text-sm text-slate-500">المطلوب: {describeRequest(request)}</p>}
        {!!failures.length && <ul role="alert" className="text-sm text-red-700">{failures.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
        <Select label="اللجنة" required value={committeeId} onChange={e=>{setCommitteeId(e.target.value);setExaminerId('');}}><option value="">اختر اللجنة</option>{committees.data?.map(row=><option key={row.id} value={row.id}>لجنة {row.number} · {row.heldAt.slice(0,10)} · {row.location}</option>)}</Select>
        {committeeId&&<p className="text-xs text-slate-500">موعد الاختبار ومكانه حسب بيانات اللجنة المختارة.</p>}
        <Select label="الممتحن" value={examinerId} onChange={(e) => setExaminerId(e.target.value)}>
          <option value="">اختر محفّظًا</option>
          {committees.data?.find(row=>row.id===committeeId)?.members.map(member=>member.userId && <option key={member.userId} value={member.userId}>{member.name}</option>)}
        </Select>
        <Input label="المكان" placeholder="قاعة الاختبارات" value={location} readOnly />
        <Textarea label="ملاحظات" value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    </Modal>
  );
}

function RejectModal({ requests, onClose, onReviewed }: { requests: ExamRequest[]; onClose: () => void; onReviewed: () => void }) {
  const queryClient = useQueryClient();
  const request = requests[0];
  const bulk = requests.length > 1;
  const [reviewNote, setReviewNote] = useState('');
  const [failures, setFailures] = useState<string[]>([]);

  const mutation = useMutation({
    mutationFn: async () => {
      const reject = (row: ExamRequest) => api.patch(`/exams/requests/${row.id}/reject`, { reviewNote: reviewNote || undefined });
      return bulk ? reviewRequestBatch(requests, reject) : { failed: [], results: [await reject(request)] };
    },
    onSuccess: ({ failed, results }) => {
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      onReviewed();
      if (results.length) notifyWriteSuccess(results, bulk ? `تم رفض ${results.length} من الطلبات المحددة` : 'تم رفض الطلب');
      if (failed.length) { setFailures(failed); return; }
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={bulk ? `رفض ${requests.length} طلبات` : `رفض طلب اختبار ${request.student.fullName}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button variant="danger" loading={mutation.isPending} disabled={!!failures.length} onClick={() => mutation.mutate()}>
            رفض الطلب
          </Button>
        </>
      }
    >
      <Textarea label="سبب الرفض" value={reviewNote} onChange={(e) => setReviewNote(e.target.value)} />
      {!!failures.length && <ul role="alert" className="mt-3 text-sm text-red-700">{failures.map((issue, index) => <li key={index}>{issue}</li>)}</ul>}
    </Modal>
  );
}

function EditExamModal({ exam, onClose }: { exam: Exam; onClose: () => void }) {
  const queryClient = useQueryClient();
  const committees=useQuery({queryKey:['examCommittees'],queryFn:async()=>(await api.get<Committee[]>('/examCommittees')).data});
  const committeeId = exam.committeeId;
  const [scheduledAt, setScheduledAt] = useState(toInputDateTime(exam.scheduledAt));
  const [examinerId, setExaminerId] = useState(exam.examiner?.id ?? '');
  const [location, setLocation] = useState(exam.location ?? '');

  const mutation = useMutation({
    mutationFn: () =>
      api.patch(`/exams/${exam.id}`, {
        scheduledAt: scheduledAt ? new Date(scheduledAt).toISOString() : undefined,
        examinerId: examinerId && examinerId !== exam.examiner?.id ? examinerId : undefined,
        location: location || undefined,
      }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم تعديل الاختبار');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`تعديل اختبار ${exam.student.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button loading={mutation.isPending} disabled={!scheduledAt} onClick={() => mutation.mutate()}>
            حفظ
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="موعد الاختبار" type="datetime-local" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} />
        <Select label="الممتحن" value={examinerId} onChange={(e) => setExaminerId(e.target.value)}>
          <option value="">اختر محفّظًا</option>
          {committees.data?.find(row=>row.id===committeeId)?.members.map(member=>member.userId && <option key={member.userId} value={member.userId}>{member.name}</option>)}
        </Select>
        <Input label="المكان" value={location} onChange={(e) => setLocation(e.target.value)} />
      </div>
    </Modal>
  );
}

function CreateRequestModal({ initialStudent, onClose }: { initialStudent?: Student | null; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState('');
  const debounced = useDebounce(search);
  const [student, setStudent] = useState<Student | null>(initialStudent ?? null);
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [planCode, setPlanCode] = useState('');
  const [note, setNote] = useState('');

  const students = useQuery({
    queryKey: ['exams', 'student-search', debounced],
    enabled: !student && debounced.trim().length > 0,
    queryFn: async () =>
      (await api.get<PaginatedResponse<Student>>('/students', { params: { search: debounced, limit: 8 } })).data,
  });
  const eligibility = useQuery({
    queryKey: ['exams', 'eligibility', student?.id],
    enabled: !!student,
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${student!.id}`)).data,
  });
  const progression = eligibility.data?.progression ?? [];
  const firstAvailable = progression.findIndex((item) => item.eligible);
  const remainingProgression = firstAvailable < 0 ? [] : progression.slice(firstAvailable);
  const nextBlockEnd = remainingProgression.findIndex((item) => item.isPassed || item.hasOpenRequest);
  const selectableBlock = nextBlockEnd < 0 ? remainingProgression : remainingProgression.slice(0, nextBlockEnd);

  const mutation = useMutation({
    mutationFn: () =>
      api.post('/exams/requests', {
        studentId: student!.id,
        sectionIds,
        combinedStage: combinedPlan().some(stage => stage.code === planCode) ? planCode : undefined,
        note: note || undefined,
      }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم تقديم طلب الاختبار');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="طلب اختبار جديد"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button loading={mutation.isPending} disabled={!student || (!sectionIds.length && !combinedPlan().some(stage => stage.code === planCode)) || eligibility.isLoading} onClick={() => mutation.mutate()}>
            تقديم الطلب ({sectionIds.length})
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ExamPlanTable selected={planCode} onSelect={student ? code => {
          if (combinedPlan().some(stage => stage.code === code)) { setPlanCode(code); setSectionIds([]); return; }
          const item = progression.find(item => item.code === code);
          if (!item?.eligible) { toast.error('هذا المقرر غير متاح للطالب؛ يجب إكمال المتطلبات السابقة'); return; }
          setPlanCode(code); setSectionIds([item.id]);
        } : undefined} />
        {student ? (
          <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2">
            <span className="text-sm font-bold text-slate-800">
              {student.fullName} <span className="numeric text-xs font-normal text-slate-400">{student.code}</span>
            </span>
            <button className="text-xs text-primary-700" onClick={() => { setStudent(null); setSectionIds([]); setPlanCode(''); }}>تغيير</button>
          </div>
        ) : (
          <div>
            <Input label="الطالب" required placeholder="ابحث باسم الطالب أو رقمه" value={search} onChange={(e) => setSearch(e.target.value)} />
            {students.data?.data.length ? (
              <ul className="mt-2 divide-y divide-slate-100 rounded-xl border border-slate-100">
                {students.data.data.map((s) => (
                  <li key={s.id}>
                    <button className="w-full px-3 py-2 text-start text-sm hover:bg-slate-50" onClick={() => setStudent(s)}>
                      {s.fullName} <span className="numeric text-xs text-slate-400">{s.code}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : debounced.trim() && !students.isLoading ? <p className="mt-2 text-xs text-slate-400">لا توجد نتائج</p> : null}
          </div>
        )}
        {student && (
          <div>
            <p className="mb-2 text-sm font-semibold">اختر مقرراً أو مجموعة متتابعة للتسميع المجتمعة</p>
            {eligibility.isLoading ? <LoadingState rows={3} /> : !selectableBlock.length ? (
              <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">لا توجد مقررات متاحة للطلب حالياً.</p>
            ) : (
              <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                {selectableBlock.map((item) => (
                  <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-slate-50">
                    <input
                      type="checkbox"
                      checked={sectionIds.includes(item.id)}
                      onChange={(event) => { setPlanCode(''); setSectionIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id)); }}
                    />
                    <span>{item.name}</span>
                    <span className="mr-auto text-xs text-slate-400">{item.kind === 'HIZB' ? 'حزب' : 'جزء'}</span>
                  </label>
                ))}
              </div>
            )}
            <p className="mt-2 text-xs leading-5 text-slate-400">يُحفظ طلب المجموعة كطلب واحد، وتبقى نتيجة كل حزب أو جزء مسجلة بشكل مستقل. يجب أن تكون المقررات المختارة متتابعة حسب التسلسل.</p>
          </div>
        )}
        <Textarea label="ملاحظات" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Modal>
  );
}
