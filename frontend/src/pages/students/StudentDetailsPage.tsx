import {attendanceRecordLabel} from '@/lib/labels';
import {RecitationMushafHistory} from '@/components/RecitationMushafHistory';
import { notifyWriteSuccess } from '@/lib/write-feedback';
import MemorizationPlans from '@/components/MemorizationPlans';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import toast from 'react-hot-toast';
import { api, apiError } from '@/lib/api';
import { useAuthStore } from '@/store/auth';
import { StudentPhoto } from '@/components/StudentPhoto';
import { RecitationFormModal } from '@/pages/recitations/RecitationsPage';
import { StudentAttendanceEditor } from './StudentAttendanceEditor';
import { StudentReviewSection } from './StudentReviewSection';
import StudentTimeline from './StudentTimeline';
import './student-profile.css';
import { ExamResultDialog } from '@/components/ExamResultDialog';
import { ExamProgressionTable } from '@/pages/exams/ExamProgressionTable';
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
  ProgressBar,
  Select,
  StatCard,
  Tabs,
  Textarea,
  cx,
} from '@/components/ui';
import { useConfirm } from '@/components/ui';
import {
  IconAward,
  IconBook,
  IconClipboard,
  IconEdit,
  IconExchange,
  IconPause,
  IconPlus,
  IconTrash,
  IconCheck,
  IconClock,
  IconEye,
  IconX,
} from '@/components/ui/Icons';
import {
  ATTENDANCE_COLORS,
  ATTENDANCE_LABELS,
  ATTENDANCE_SHORT,
  COURSE_TYPE_COLORS,
  COURSE_TYPE_LABELS,
  EVALUATION_COLORS,
  EVALUATION_LABELS,
  EXAM_STATUS_COLORS,
  EXAM_STATUS_LABELS,
  STUDENT_STATUS_COLORS,
  STUDENT_STATUS_LABELS,
  describeExamSections,
} from '@/lib/labels';
import { calcAge, formatDate, formatDateShort, formatDateTime, formatParts, timeAgo } from '@/lib/format';
import type {
  AttendanceRecord,
  Circle,
  Evaluation,
  Exam,
  ExamEligibility,
  PaginatedResponse,
  PreparationAssignment,
  Recitation,
  Student,
  StudentNote,
  SuspensionAction,
} from '@/types';

// ============================================================================
// Helper Functions
// ============================================================================

function getStatusColor(status: string): string {
  const colors: Record<string, string> = {
    'PENDING': 'bg-amber-100 text-amber-800',
    'APPROVED': 'bg-emerald-100 text-emerald-800',
    'REJECTED': 'bg-red-100 text-red-800',
    'SCHEDULED': 'bg-blue-100 text-blue-800',
    'COMPLETED': 'bg-slate-100 text-slate-800',
    'CANCELLED': 'bg-gray-100 text-gray-800',
    'IN_PROGRESS': 'bg-purple-100 text-purple-800',
    'ACTIVE': 'bg-emerald-100 text-emerald-800',
    'INACTIVE': 'bg-gray-100 text-gray-800',
    'SUSPENDED': 'bg-red-100 text-red-800',
    'ACTIVITY': 'bg-amber-100 text-amber-800',
  };
  return colors[status] || 'bg-slate-100 text-slate-600';
}

function getStatusLabel(status: string): string {
  const labels: Record<string, string> = {
    'PENDING': 'قيد الانتظار',
    'APPROVED': 'تمت الموافقة',
    'REJECTED': 'مرفوض',
    'SCHEDULED': 'مجدول',
    'COMPLETED': 'مكتمل',
    'CANCELLED': 'ملغي',
    'IN_PROGRESS': 'قيد التنفيذ',
    'ACTIVE': 'نشط',
    'INACTIVE': 'غير نشط',
    'SUSPENDED': 'موقوف',
    'ACTIVITY': 'نشاط',
  };
  return labels[status] || status;
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function StudentDetailsPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();
  const confirm = useConfirm();

  const [tab, setTab] = useState('history');
  const [modal, setModal] = useState<'evaluation' | 'note' | 'transfer' | 'suspend' | 'exam' | 'edit' | null>(null);

  const canManage = ['ADMIN', 'SUPERVISOR', 'TEACHER'].includes(user.role);

  const approval = useMutation({
    networkMode: 'always',
    mutationFn: (isApproved: boolean) => api.patch(`/students/${id}/approval`, { isApproved }),
    onSuccess: async (result) => {
      notifyWriteSuccess(result, 'تم تحديث اعتماد الطالب');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['students', id] }),
        queryClient.invalidateQueries({ queryKey: ['students'] }),
      ]);
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const {
    data: student,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ['students', id],
    queryFn: async () => (await api.get<Student>(`/students/${id}`)).data,
    enabled: !!id,
  });

  const { data: history } = useQuery({
    queryKey: ['students', id, 'history'],
    queryFn: async () => (await api.get(`/students/${id}/history`)).data,
    enabled: !!id && (tab === 'history' || tab === 'overview'),
  });

  const { data: studentExamRequests } = useQuery({
    queryKey: ['exams', 'requests', id],
    queryFn: async () => (await api.get('/exams/requests', { params: { studentId: id, limit: 50 } })).data,
    enabled: !!id && (tab === 'history' || tab === 'overview'),
  });

  const { data: attendance } = useQuery({
    queryKey: ['attendance', { studentId: id }],
    queryFn: async () =>
      (await api.get<PaginatedResponse<AttendanceRecord>>('/attendance', { params: { studentId: id, limit: 60 } })).data,
    enabled: !!id && tab === 'attendance',
  });

  const { data: recitations } = useQuery({
    queryKey: ['recitations', { studentId: id }],
    queryFn: async () =>
      (await api.get<PaginatedResponse<Recitation>>('/recitations', { params: { studentId: id, limit: 50 } })).data,
    enabled: !!id && tab === 'recitations',
  });

  const { data: progress } = useQuery({
    queryKey: ['recitations', id, 'progress'],
    queryFn: async () => (await api.get(`/recitations/student/${id}/progress`)).data,
    enabled: !!id && (tab === 'recitations' || tab === 'overview'),
  });

  const { data: eligibility } = useQuery({
    queryKey: ['exams', 'eligibility', id],
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${id}`)).data,
    enabled: !!id && tab === 'exams',
  });

  const { data: exams } = useQuery({
    queryKey: ['exams', { studentId: id }],
    queryFn: async () => (await api.get('/exams', { params: { studentId: id, limit: 50 } })).data,
    enabled: !!id && tab === 'exams',
  });

  const { data: notes } = useQuery({
    queryKey: ['students', id, 'notes'],
    queryFn: async () => (await api.get<StudentNote[]>(`/students/${id}/notes`)).data,
    enabled: !!id && tab === 'notes',
  });

  // Exam Requests mutations
  const rejectRequest = useMutation({
    mutationFn: ({ requestId, reason }: { requestId: string; reason: string }) =>
      api.patch(`/exams/requests/${requestId}/reject`, { reviewNote: reason }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم رفض طلب الاختبار');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const deleteExam = useMutation({
    mutationFn: (examId: string) => api.delete(`/exams/${examId}`),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم حذف الاختبار');
      queryClient.invalidateQueries({ queryKey: ['exams'] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const deleteNote = useMutation({
    mutationFn: (noteId: string) => api.delete(`/students/${id}/notes/${noteId}`),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم حذف الملاحظة');
      queryClient.invalidateQueries({ queryKey: ['students', id, 'notes'] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  if (isLoading) return <LoadingState rows={6} />;
  if (isError || !student) return <ErrorState message="تعذر تحميل ملف الطالب" onRetry={() => refetch()} />;

  const tabs = [
    { key: 'history', label: 'السجل' },
    { key: 'overview', label: 'نظرة عامة' },
    { key: 'attendance', label: 'الحضور' },
    { key: 'points', label: 'النقاط' },
    { key: 'recitations', label: 'التسميع' },
    { key: 'review', label: 'المراجعة' },
    { key: 'consolidation', label: 'التثبيت' },
    { key: 'exams', label: 'الاختبارات' },
    { key: 'courses', label: 'الدورات' },
    { key: 'preparations', label: 'التحضير' },
    { key: 'notes', label: 'الملاحظات' },
  ];

  return (
    <div className="student-profile">
      <PageHeader
        title="ملف الطالب"
        breadcrumb={
          <Link to="/students" className="hover:text-primary-700">
            الطلاب
          </Link>
        }
      />
      <div className="student-profile-identity">
        <div className="student-profile-photo">
          <StudentPhoto
            studentId={student.id}
            fullName={student.fullName}
            photoUrl={student.photoUrl}
            size={64}
            editable={canManage}
            onChanged={() => queryClient.invalidateQueries({ queryKey: ['students', id] })}
          />
          <span className="student-profile-photo-caption">{student.photoUrl ? 'صورة الطالب' : 'لا توجد صورة للطالب بعد'}</span>
        </div>
        <div className="student-profile-person">
          <h2>{student.fullName}</h2>
          <p><span className="numeric">رقم الطالب {student.code.replace(/^ST-/i, '')}</span><span>{calcAge(student.birthDate)}</span><span>{student.circle?.name ?? 'غير مسجل في حلقة'}</span></p>
          <p><span>رقم الهوية: {student.nationalId ?? 'غير مسجل'}</span><span>تاريخ الميلاد: {student.birthDate ? formatDate(student.birthDate) : 'غير مسجل'}</span></p>
          <div className="student-profile-badges"><Badge className={STUDENT_STATUS_COLORS[student.status]}>{STUDENT_STATUS_LABELS[student.status]}</Badge><Badge className={student.isApproved ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}>{student.isApproved ? 'معتمد' : 'غير معتمد'}</Badge>{student.evaluation && <Badge className={EVALUATION_COLORS[student.evaluation]}>{EVALUATION_LABELS[student.evaluation]}</Badge>}</div>
        </div>
        {canManage && <div className="student-profile-actions">
              <Button variant="secondary" size="sm" icon={<IconEdit size={15} />} onClick={() => setModal('edit')}>
                تعديل
              </Button>
              <Button variant="secondary" size="sm" icon={<IconAward size={15} />} onClick={() => setModal('evaluation')}>
                التقييم
              </Button>
              <Select aria-label="إجراءات الطالب" value="" onChange={event => {
                const action = event.target.value;
                if (action === 'transfer' || action === 'suspend' || action === 'exam') setModal(action);
                event.target.value = '';
              }}>
                <option value="">إجراء للطالب…</option>
                <option value="transfer">طلب نقل</option>
                <option value="suspend">طلب فصل أو إيقاف</option>
                <option value="exam">طلب اختبار</option>
              </Select>
        </div>}
      </div>
      <div className="student-profile-tabs"><Tabs tabs={tabs} active={tab} onChange={setTab} /></div>

      {student.status === 'ACTIVITY' && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4">
          <IconPause size={20} className="text-amber-600" />
          <div className="flex-1">
            <p className="text-sm font-bold text-amber-900">مُحوَّل إلى برنامج النشاط</p>
            <p className="text-xs leading-6 text-amber-800">
              الطالب خارج حلقات التحفيظ وما زال مسجّلاً في السجل الموحّد.
              {student.activeSuspension?.reason ? ` السبب: ${student.activeSuspension.reason}` : ''}
            </p>
          </div>
        </div>
      )}

      {student.status === 'SUSPENDED' && student.activeSuspension && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-red-100 bg-red-50 px-5 py-4">
          <IconPause size={20} className="text-red-600" />
          <div className="flex-1">
            <p className="text-sm font-bold text-red-800">
              الطالب موقوف
              {student.activeSuspension.remainingDays != null && (
                <>
                  {' '}— متبقٍ <span className="numeric">{student.activeSuspension.remainingDays}</span> يوم
                </>
              )}
            </p>
            <p className="text-xs text-red-700">
              السبب: {student.activeSuspension.reason}
              {student.activeSuspension.endDate
                ? ` — حتى ${formatDate(student.activeSuspension.endDate)}`
                : ''}
            </p>
          </div>
        </div>
      )}

      <div className="student-profile-stats mb-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="نسبة الحضور"
          value={`${student.attendanceSummary?.attendanceRate ?? 0}%`}
          icon={<IconClipboard size={22} />}
          tone={
            (student.attendanceSummary?.attendanceRate ?? 0) >= 80
              ? 'emerald'
              : (student.attendanceSummary?.attendanceRate ?? 0) >= 60
                ? 'amber'
                : 'red'
          }
          hint={`${student.attendanceSummary?.total ?? 0} سجل`}
        />
        <StatCard
          label="الأجزاء المحفوظة"
          value={formatParts(student.memorizedParts)}
          icon={<IconBook size={22} />}
          hint={
            eligibility
              ? `${eligibility.hizbPassed} حزباً مجتازاً من ${eligibility.hizbTotal}`
              : 'من 30 جزءاً'
          }
        />
        <StatCard
          label="جلسات التسميع"
          value={progress?.totalSessions ?? 0}
          icon={<IconBook size={22} />}
          tone="sky"
          hint={progress?.totalPages ? `${progress.totalPages} صفحة` : undefined}
        />
        <StatCard
          label="الأحزاب المجتازة"
          value={eligibility?.hizbPassed ?? student.examSummary?.passed ?? 0}
          icon={<IconAward size={22} />}
          tone="purple"
          hint={student.examSummary?.lastPassedSection ?? undefined}
        />
        <StatCard
          label="رصيد النقاط"
          value={student.points?.total ?? student.totalPoints ?? 0}
          icon={<IconAward size={22} />}
          tone="amber"
          hint={
            student.points
              ? `${student.points.fromRecitations} من التسميع + ${student.points.fromSurahs} من السور + ${student.points.fromAttendance??0} من الحضور`
              : undefined
          }
        />
      </div>

      {tab === 'review' && <StudentReviewSection key="review" mode="review" student={student} canManage={canManage} />}
      {tab === 'consolidation' && <StudentReviewSection key="consolidation" mode="consolidation" student={student} canManage={canManage} />}

      {tab === 'overview' && <>
        <div className="mb-5"><Link to={`/students/achievements/${student.id}`} className="inline-flex items-center gap-2 rounded-xl bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900"><IconAward size={18} />إنجازات الطالب</Link></div>
        <MemorizationPlans studentId={student.id}/>
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <span className="text-sm font-semibold text-slate-600">اعتماد الطالب</span>
          <Badge className={student.isApproved ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}>{student.isApproved ? 'معتمد' : 'غير معتمد'}</Badge>
          {['ADMIN', 'TEACHER'].includes(user.role) && <Button className="ms-auto" size="sm" variant="secondary" loading={approval.isPending} onClick={() => approval.mutate(!student.isApproved)}>{student.isApproved ? 'إلغاء الاعتماد' : 'اعتماد الطالب'}</Button>}
        </div>
        {history && <StudentTimeline history={history} examRequests={studentExamRequests?.data ?? []} preview />}
        <OverviewTab student={student} progress={progress} />
      </>}
      {tab === 'attendance' && <AttendanceTab records={attendance?.data ?? []} summary={student.attendanceSummary} student={student} canManage={canManage} />}
      {tab === 'recitations' && <RecitationsTabComponent records={recitations?.data ?? []} progress={progress} student={student} canManage={canManage} />}
      {tab === 'exams' && (
        <ExamsTabComponent 
          studentId={id}
          student={student}
          eligibility={eligibility} 
          exams={exams?.data ?? []} 
          canManage={['ADMIN', 'EXAM_COMMITTEE'].includes(user.role)}
          onReject={(requestId, reason) => rejectRequest.mutate({ requestId, reason })}
          onDelete={deleteExam.mutate}
          canEditMilestones={(user.role === 'ADMIN' || user.role === 'FOUNDER')}
          onRequestExam={() => setModal('exam')}
          isPending={rejectRequest.isPending || deleteExam.isPending}
        />
      )}
      {tab === 'points' && <PointsTab student={student} canManage={canManage} />}
      {tab === 'courses' && <CoursesTab student={student} />}
      {tab === 'preparations' && <PreparationsTab student={student} canManage={canManage} />}
      {tab === 'notes' && (
        <Card
          title="ملاحظات الطالب"
          action={
            canManage && (
              <Button size="sm" icon={<IconPlus size={15} />} onClick={() => setModal('note')}>
                إضافة ملاحظة
              </Button>
            )
          }
          padded={false}
        >
          {notes?.length ? (
            <ul className="divide-y divide-slate-100">
              {notes.map((note) => (
                <li key={note.id} className="flex gap-3 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm leading-6 text-slate-700">{note.body}</p>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {note.author.fullName} — {timeAgo(note.createdAt)}
                      {note.isPrivate && (
                        <Badge className="mr-2 bg-slate-100 text-slate-500">داخلية</Badge>
                      )}
                    </p>
                  </div>
                  {canManage && (note.author.id === user.id || (user.role === 'ADMIN' || user.role === 'FOUNDER')) && (
                    <button
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'حذف الملاحظة',
                          message: 'سيتم حذف هذه الملاحظة نهائياً من ملف الطالب.',
                          confirmLabel: 'حذف',
                        });
                        if (ok) deleteNote.mutate(note.id);
                      }}
                      className="h-fit rounded-lg p-2 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
                    >
                      <IconTrash size={15} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState title="لا توجد ملاحظات" icon={<IconClipboard size={24} />} />
          )}
        </Card>
      )}
      {tab === 'history' && <HistoryTab history={history} examRequests={studentExamRequests?.data ?? []} />}

      {modal === 'evaluation' && <EvaluationModal student={student} onClose={() => setModal(null)} />}
      {modal === 'note' && <NoteModal studentId={id} onClose={() => setModal(null)} />}
      {modal === 'transfer' && <TransferModal student={student} onClose={() => setModal(null)} />}
      {modal === 'suspend' && <SuspendModal student={student} onClose={() => setModal(null)} />}
      {modal === 'edit' && <EditStudentModal student={student} onClose={() => setModal(null)} />}
      {modal === 'exam' && <StudentExamRequestModal student={student} onClose={() => setModal(null)} />}
    </div>
  );
}

// ============================================================================
// TAB COMPONENTS
// ============================================================================

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-50 py-2.5 last:border-0">
      <span className="shrink-0 text-xs font-semibold text-slate-400">{label}</span>
      <span className="text-left text-sm font-medium text-slate-700">{value || '—'}</span>
    </div>
  );
}

function OverviewTab({ student, progress }: { student: Student; progress: any }) {
  return (
    <div className="grid gap-5 lg:grid-cols-3">
      <Card title="البيانات الشخصية" className="lg:col-span-1">
        <InfoRow label="رقم الطالب" value={<span className="numeric">{student.code.replace(/^ST-/i, '')}</span>} />
        <InfoRow label="تاريخ الميلاد" value={formatDate(student.birthDate)} />
        <InfoRow label="البريد الإلكتروني" value={student.user?.email} />
        <InfoRow label="اسم المستخدم" value={student.user?.username} />
        <InfoRow label="العمر" value={calcAge(student.birthDate)} />
        <InfoRow label="رقم الهوية" value={<span className="numeric" dir="ltr">{student.nationalId}</span>} />
        <InfoRow label="العنوان" value={student.address} />
        <InfoRow label="تاريخ التسجيل" value={formatDate(student.enrollmentDate)} />
        <InfoRow
          label="الحالة"
          value={
            <Badge className={STUDENT_STATUS_COLORS[student.status]}>
              {STUDENT_STATUS_LABELS[student.status]}
            </Badge>
          }
        />
      </Card>

      <Card title="الحلقة" className="lg:col-span-1">
        <InfoRow
          label="الحلقة"
          value={
            student.circle ? (
              <Link to={`/circles/${student.circle.id}`} className="text-primary-700 hover:underline">
                {student.circle.name}
              </Link>
            ) : null
          }
        />
        <InfoRow label="المعلم" value={student.teacherName} />
        <InfoRow label="المشرف" value={student.supervisorName} />
      </Card>

      <Card title="جهة اتصال الطوارئ" className="lg:col-span-1">
        <InfoRow
          label="اسم جهة الاتصال"
          value={student.guardianName}
        />
        <InfoRow
          label="رقم الهوية"
          value={<span className="numeric" dir="ltr">{student.fatherNationalId}</span>}
        />
        <InfoRow
          label="رقم الجوال"
          value={<span dir="ltr">{student.guardianPhone}</span>}
        />
        <InfoRow label="صلة القرابة" value={student.guardianRelation} />
      </Card>

      <Card title="المستوى والتقييم" className="lg:col-span-1">
        <div className="mb-4">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-500">الأجزاء المحفوظة</span>
            <span className="numeric font-bold text-slate-700">{formatParts(student.memorizedParts)} / 30</span>
          </div>
          <ProgressBar value={student.memorizedParts} max={30} showLabel />
        </div>
        <InfoRow
          label="التقييم الحالي"
          value={
            student.evaluation ? (
              <Badge className={EVALUATION_COLORS[student.evaluation]}>
                {EVALUATION_LABELS[student.evaluation]}
              </Badge>
            ) : null
          }
        />
        <InfoRow label="ملاحظة التقييم" value={student.evaluationNote} />
        <InfoRow label="تاريخ التقييم" value={formatDate(student.evaluatedAt)} />
        <InfoRow label="السورة الحالية" value={student.currentSurah} />
        <InfoRow
          label="آخر تسميع"
          value={
            student.lastRecitation
              ? `${student.lastRecitation.fromSurah} ${student.lastRecitation.fromAyah} — ${student.lastRecitation.toSurah} ${student.lastRecitation.toAyah}`
              : null
          }
        />
        {progress?.totalPages > 0 && (
          <InfoRow label="إجمالي الصفحات" value={<span className="numeric">{progress.totalPages}</span>} />
        )}
      </Card>

      {typeof student.notes === 'string' && student.notes && (
        <Card title="ملاحظات عامة" className="lg:col-span-3">
          <p className="whitespace-pre-wrap text-sm leading-7 text-slate-600">{student.notes}</p>
        </Card>
      )}
    </div>
  );
}

function AttendanceTab({ records, summary, student, canManage }: { records: AttendanceRecord[]; summary?: Student['attendanceSummary']; student: Student; canManage: boolean }) {
  return (
    <div className="space-y-5">
      {summary && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="إجمالي السجلات" value={summary.total} tone="slate" />
          <StatCard label="حاضر" value={summary.present} tone="emerald" />
          <StatCard label="غياب بعذر" value={summary.excused} tone="amber" />
          <StatCard label="غياب بدون عذر" value={summary.absent} tone="red" />
        </div>
      )}

      {canManage&&<StudentAttendanceEditor key={student.id} student={student}/>}
      <Card title="سجل الحضور" padded={false}>
        {records.length ? (
          <div className="table-wrap border-0 shadow-none">
            <table className="table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>الحالة</th>
                  <th>الحلقة</th>
                  <th>سبب العذر</th>
                  <th>بواسطة</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="numeric">{formatDateShort(rec.date)}</td>
                    <td>
                      <Badge className={ATTENDANCE_COLORS[rec.status]}>{attendanceRecordLabel(rec)}</Badge>
                    </td>
                    <td className="text-xs text-slate-500">{rec.circle?.name}</td>
                    <td className="text-xs text-slate-500">{rec.note ?? '—'}</td>
                    <td className="text-xs text-slate-500">{rec.recordedBy?.fullName ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="لا توجد سجلات حضور" icon={<IconClipboard size={24} />} />
        )}
      </Card>
    </div>
  );
}

function RecitationsTabComponent({ records, progress, student, canManage }: { records: Recitation[]; progress: any; student: Student; canManage: boolean }) {
  const [adding,setAdding]=useState(false);
  return (
    <div className="space-y-5">
      {progress && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <StatCard label="إجمالي الجلسات" value={progress.totalSessions ?? 0} tone="slate" />
          <StatCard label="صفحات تم تسميعها" value={progress.totalPages ?? 0} tone="sky" />
          <StatCard label="آيات تم تسميعها" value={progress.totalVerses ?? 0} tone="emerald" />
          <StatCard label="متوسط الصفحات/جلسة" value={progress.averagePagesPerSession?.toFixed(1) ?? '—'} tone="amber" />
        </div>
      )}

      {adding&&<RecitationFormModal student={student} onClose={()=>setAdding(false)}/>}
      <Card title="سجل التسميع" action={canManage&&<Button size="sm" icon={<IconPlus size={15}/>} onClick={()=>setAdding(true)}>إضافة تسميع</Button>} padded={false}>
        {records.length ? (
          <div className="table-wrap border-0 shadow-none">
            <table className="table">
              <thead>
                <tr>
                  <th>التاريخ</th>
                  <th>المدى</th>
                  <th>الأخطاء</th>
                  <th>التنبيهات</th>
                </tr>
              </thead>
              <tbody>
                {records.map((rec) => (
                  <tr key={rec.id}>
                    <td className="numeric">{formatDateShort(rec.date)}</td>
                    <td>
                      {rec.fromSurah} {rec.fromAyah} — {rec.toSurah} {rec.toAyah}
                    </td>
                    <td className="numeric text-red-600">{rec.mistakes ?? 0}<RecitationMushafHistory record={rec}/></td>
                    <td className="numeric text-amber-600">{rec.warnings ?? 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <EmptyState title="لا توجد جلسات تسميع" icon={<IconBook size={24} />} />
        )}
      </Card>
    </div>
  );
}

// ============================================================================
// EXAMS TAB
// ============================================================================

function ExamsTabComponent({ 
  studentId,
  student,
  eligibility, 
  exams, 
  canManage,
  canEditMilestones,
  onRequestExam,
  onReject,
  onDelete,
  isPending
}: { 
  studentId: string;
  student: Student;
  eligibility?: ExamEligibility; 
  exams: any[];
  canManage: boolean;
  canEditMilestones: boolean;
  onRequestExam: () => void;
  onReject: (id: string, reason: string) => void;
  onDelete: (id: string) => void;
  isPending: boolean;
}) {
  const confirm = useConfirm();
  const [rejectModal, setRejectModal] = useState<{ id: string; reason: string } | null>(null);
  const [correctingResult, setCorrectingResult] = useState<Exam | null>(null);

  const { data: requestsData, refetch: refetchRequests } = useQuery({
    queryKey: ['exams', 'requests', studentId],
    queryFn: async () => (await api.get('/exams/requests', { params: { studentId } })).data,
    enabled: !!studentId,
  });

  const { data: scheduledData, refetch: refetchScheduled } = useQuery({
    queryKey: ['exams', 'scheduled', studentId],
    queryFn: async () => (await api.get('/exams', { params: { studentId, status: 'SCHEDULED' } })).data,
    enabled: !!studentId,
  });

  const requests = requestsData?.data || [];
  const scheduledExams = scheduledData?.data || [];

  const [examSubTab, setExamSubTab] = useState('requests');

  const examTabs = [
    { key: 'history', label: 'سجل الاختبارات' },
    { key: 'requests', label: 'طلبات الاختبار' },
    { key: 'scheduled', label: 'اختبارات مجدولة' },
  ];

  return (
    <div className="space-y-5">
      {eligibility && (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard label="الأحزاب المجتازة" value={eligibility.hizbPassed} tone="purple" />
          <StatCard label="إجمالي الأحزاب" value={eligibility.hizbTotal} tone="slate" />
          <StatCard 
            label="نسبة الإنجاز" 
            value={`${Math.round((eligibility.hizbPassed / eligibility.hizbTotal) * 100)}%`} 
            tone="emerald" 
          />
        </div>
      )}

      <ExamProgressionTable studentId={studentId} canEditMilestones={canEditMilestones} canRequest={['ADMIN', 'SUPERVISOR', 'TEACHER'].includes(useAuthStore.getState().user?.role ?? '')} eligibility={eligibility} exams={exams as any[]} loading={!eligibility} />

      <Tabs tabs={examTabs} active={examSubTab} onChange={setExamSubTab} />
      {correctingResult && <ExamResultDialog exam={correctingResult} onClose={() => setCorrectingResult(null)} />}

      {examSubTab === 'history' && (
        <Card title="سجل الاختبارات" padded={false}>
          {exams.length ? (
            <div className="table-wrap border-0 shadow-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>التاريخ</th>
                    <th>المدى</th>
                    <th>الحالة</th>
                    <th>النتيجة</th>
                    <th>العلامة / 100</th><th>الأخطاء</th><th>التنبيهات</th><th>الأحكام / 10</th>
                    {canEditMilestones && <th>تعديل النتيجة</th>}
                  </tr>
                </thead>
                <tbody>
                  {exams.map((exam) => (
                    <tr key={exam.id}>
                      <td className="numeric">{formatDateShort(exam.scheduledAt)}</td>
                      <td>{describeExamSections(exam.section, exam.sections)}</td>
                      <td>
                        <Badge className={getStatusColor(exam.status)}>
                          {getStatusLabel(exam.status)}
                        </Badge>
                      </td>
                      <td>
                        {exam.result === 'PASSED' ? (
                          <Badge className="bg-emerald-100 text-emerald-800">ناجح</Badge>
                        ) : exam.result === 'FAILED' ? (
                          <Badge className="bg-red-100 text-red-800">لم يجتز</Badge>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="numeric">{exam.score ?? '—'}</td>
                      <td className="numeric">{exam.grading?.mistakes ?? exam.mistakes ?? '—'}</td>
                      <td className="numeric">{exam.grading?.alerts ?? '—'}</td>
                      <td className="numeric">{exam.grading?.tajweed ?? '—'}</td>
                      {canEditMilestones && <td>{exam.status === 'COMPLETED' && <Button size="sm" variant="secondary" onClick={() => setCorrectingResult({...exam,student:exam.student??student})}>تعديل العلامة</Button>}</td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="لا يوجد سجل اختبارات" icon={<IconAward size={24} />} />
          )}
        </Card>
      )}

      {examSubTab === 'requests' && (
        <Card title="طلبات الاختبار" padded={false}>
          {requests.length ? (
            <div className="table-wrap border-0 shadow-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>المطلوب</th>
                    <th>المعلم</th>
                    <th>التاريخ</th>
                    <th>الحالة</th>
                    {canManage && <th>إجراء</th>}
                  </tr>
                </thead>
                <tbody>
                  {requests.map((request: any) => (
                    <tr key={request.id}>
                      <td className="text-sm">{describeExamSections(request.section, request.sections)}</td>
                      <td className="text-sm text-slate-600">{request.teacher?.fullName || request.teacherName || '—'}</td>
                      <td className="numeric">{formatDateShort(request.createdAt)}</td>
                      <td>
                        <Badge className={getStatusColor(request.status)}>
                          {getStatusLabel(request.status)}
                        </Badge>
                      </td>
                      {canManage && request.status === 'PENDING' && (
                        <td>
                          <div className="flex items-center gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-red-600 hover:bg-red-50"
                              onClick={() => setRejectModal({ id: request.id, reason: '' })}
                              loading={isPending}
                            >
                              <IconX size={16} />
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="لا توجد طلبات اختبار" icon={<IconClock size={24} />} />
          )}
        </Card>
      )}

      {examSubTab === 'scheduled' && (
        <Card title="الاختبارات المجدولة" padded={false}>
          {scheduledExams.length ? (
            <div className="table-wrap border-0 shadow-none">
              <table className="table">
                <thead>
                  <tr>
                    <th>المدى</th>
                    <th>التاريخ</th>
                    <th>الممتحن</th>
                    <th>الحالة</th>
                    {canManage && <th>إجراء</th>}
                  </tr>
                </thead>
                <tbody>
                  {scheduledExams.map((exam: any) => (
                    <tr key={exam.id}>
                      <td className="text-sm">{describeExamSections(exam.section, exam.sections)}</td>
                      <td className="numeric">{formatDateShort(exam.scheduledAt)}</td>
                      <td className="text-sm text-slate-600">{exam.examiner?.fullName || exam.examinerName || 'غير محدد'}</td>
                      <td>
                        <Badge className={getStatusColor(exam.status)}>
                          {getStatusLabel(exam.status)}
                        </Badge>
                      </td>
                      {canManage && (
                        <td>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="text-red-600 hover:bg-red-50"
                            onClick={async () => {
                              const ok = await confirm({
                                title: 'حذف موعد اختبار غير مرصود',
                                message: 'يُحذف الموعد غير المرصود ويعود طلبه للانتظار. لا تُحذف النتائج المكتملة أو سجلات التقدم. هل تريد المتابعة؟',
                                confirmLabel: 'حذف',
                                variant: 'danger',
                              });
                              if (ok) onDelete(exam.id);
                            }}
                            loading={isPending}
                          >
                            <IconTrash size={16} />
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState title="لا توجد اختبارات مجدولة" icon={<IconClock size={24} />} />
          )}
        </Card>
      )}

      {rejectModal && (
        <Modal
          open
          onClose={() => setRejectModal(null)}
          title="رفض طلب الاختبار"
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setRejectModal(null)}>
                إلغاء
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  if (rejectModal.reason.trim()) {
                    onReject(rejectModal.id, rejectModal.reason);
                    setRejectModal(null);
                  } else {
                    toast.error('يرجى كتابة سبب الرفض');
                  }
                }}
                loading={isPending}
                disabled={!rejectModal.reason.trim()}
              >
                رفض
              </Button>
            </>
          }
        >
          <Textarea
            label="سبب الرفض"
            required
            rows={3}
            value={rejectModal.reason}
            onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })}
            placeholder="اذكر سبب رفض طلب الاختبار..."
          />
        </Modal>
      )}
    </div>
  );
}

// ============================================================================
// HISTORY TAB
// ============================================================================

function HistoryTab({ history, examRequests }: { history: any; examRequests: any[] }) {
  if (!history) return <LoadingState rows={4} />;

  return (
    <>
    <StudentTimeline history={history} examRequests={examRequests} />
    <div className="grid gap-5 lg:grid-cols-2">
      <Card title="سجل الإنذارات والاستدعاءات" padded={false}>
        {history.summons?.length ? <ul className="divide-y divide-slate-100">
          {history.summons.map((item: any) => <li key={item.id} className="px-5 py-3">
            <p className="text-sm font-semibold text-slate-700">{item.title}</p>
            <p className="mt-1 whitespace-pre-wrap text-xs text-slate-600">{item.body}</p>
            <p className="mt-1 text-[11px] text-slate-400">{item.issuedBy?.fullName} · {formatDateShort(item.createdAt)}</p>
          </li>)}
        </ul> : <EmptyState title="لا توجد إنذارات أو استدعاءات مسجلة" />}
      </Card>
      <Card title="سجل الحلقات" padded={false}>
        {history.memberships?.length ? (
          <ul className="divide-y divide-slate-100">
            {history.memberships.map((m: any) => (
              <li key={m.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-700">{m.circle.name}</p>
                  <p className="text-xs text-slate-400">{m.reason ?? '—'}</p>
                </div>
                <div className="text-left text-[11px] text-slate-500">
                  <p className="numeric">{formatDateShort(m.startedAt)}</p>
                  <p className="numeric">{m.endedAt ? formatDateShort(m.endedAt) : 'حتى الآن'}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="لا يوجد سجل" />
        )}
      </Card>

      <Card title="سجل الإيقاف" padded={false}>
        {history.suspensions?.length ? (
          <ul className="divide-y divide-slate-100">
            {history.suspensions.map((s: any) => (
              <li key={s.id} className="px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-slate-700">
                    <span className="numeric">{s.durationDays}</span> يوم
                  </p>
                  <Badge className={getStatusColor(s.status || 'PENDING')}>
                    {getStatusLabel(s.status || 'PENDING')}
                  </Badge>
                </div>
                <p className="mt-0.5 text-xs text-slate-500">{s.reason}</p>
                <p className="numeric mt-0.5 text-[11px] text-slate-400">
                  {formatDateShort(s.startDate)} — {formatDateShort(s.endDate)}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="لا يوجد سجل إيقاف" />
        )}
      </Card>

      <Card title="سجل التقييمات" padded={false}>
        {history.evaluations?.length ? (
          <ul className="divide-y divide-slate-100">
            {history.evaluations.map((e: any) => (
              <li key={e.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div>
                  <Badge className={EVALUATION_COLORS[e.evaluation as Evaluation]}>
                    {EVALUATION_LABELS[e.evaluation as Evaluation]}
                  </Badge>
                  {e.note && <p className="mt-1 text-xs text-slate-500">{e.note}</p>}
                </div>
                <div className="text-left text-[11px] text-slate-400">
                  <p>{e.author?.fullName}</p>
                  <p className="numeric">{formatDateShort(e.createdAt)}</p>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="لا يوجد سجل تقييمات" />
        )}
      </Card>

      <Card title="سجل طلبات الاختبار" padded={false}>
        {examRequests.length ? (
          <ul className="divide-y divide-slate-100">
            {examRequests.map((request) => (
              <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-700">{describeExamSections(request.section, request.sections)}</p>
                  <p className="numeric mt-1 text-[11px] text-slate-400">{formatDateShort(request.createdAt)}</p>
                  {request.reviewNote && <p className="mt-1 text-xs text-slate-500">ملاحظة: {request.reviewNote}</p>}
                </div>
                <Badge className={getStatusColor(request.status)}>{getStatusLabel(request.status)}</Badge>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="لا توجد طلبات اختبار سابقة" icon={<IconClock size={24} />} />
        )}
      </Card>

      <Card title="سجل الاختبارات" padded={false}>
        {history.exams?.length ? (
          <ul className="divide-y divide-slate-100">
            {history.exams.map((e: any) => (
              <li key={e.id} className="flex items-center justify-between gap-3 px-5 py-3">
                <div>
                  <p className="text-sm font-semibold text-slate-700">{describeExamSections(e.section, e.sections)}</p>
                  <p className="numeric text-[11px] text-slate-400">{formatDateShort(e.scheduledAt)}</p>
                </div>
                {e.result ? (
                  <Badge className={e.result === 'PASSED' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-800'}>
                    {e.result === 'PASSED' ? 'ناجح' : 'لم يجتز'} <span className="numeric">{e.score}</span>
                  </Badge>
                ) : (
                  <Badge className={getStatusColor(e.status || 'PENDING')}>
                    {getStatusLabel(e.status || 'PENDING')}
                  </Badge>
                )}
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState title="لا يوجد سجل اختبارات" />
        )}
      </Card>
    </div>
    </>
  );
}

// ============================================================================
// MODAL COMPONENTS
// ============================================================================

function EvaluationModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [evaluation, setEvaluation] = useState<string>(student.evaluation ?? 'GOOD');
  const [note, setNote] = useState('');

  const mutation = useMutation({
    mutationFn: () => api.patch(`/students/${student.id}/evaluation`, { evaluation, note: note || undefined }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم تحديث تقييم الطالب');
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="تحديد التقييم"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
            حفظ التقييم
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-2">
          {(Object.keys(EVALUATION_LABELS) as Evaluation[]).map((key) => (
            <button
              key={key}
              onClick={() => setEvaluation(key)}
              className={cx(
                'flex items-center justify-between rounded-xl border px-4 py-3 text-sm font-semibold transition',
                evaluation === key
                  ? 'border-primary-500 bg-primary-50 text-primary-800'
                  : 'border-slate-200 text-slate-600 hover:bg-slate-50',
              )}
            >
              {EVALUATION_LABELS[key]}
              {evaluation === key && <span className="h-2 w-2 rounded-full bg-primary-600" />}
            </button>
          ))}
        </div>
        <Textarea label="ملاحظة (اختياري)" value={note} onChange={(e) => setNote(e.target.value)} />
      </div>
    </Modal>
  );
}

function NoteModal({ studentId, onClose }: { studentId: string; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [body, setBody] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);

  const mutation = useMutation({
    mutationFn: () => api.post(`/students/${studentId}/notes`, { body, isPrivate }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تمت إضافة الملاحظة');
      queryClient.invalidateQueries({ queryKey: ['students', studentId, 'notes'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="إضافة ملاحظة"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending} disabled={!body.trim()}>
            إضافة
          </Button>
        </>
      }
    >
      <Textarea label="نص الملاحظة" required rows={4} value={body} onChange={(e) => setBody(e.target.value)} />
      <label className="mt-3 flex cursor-pointer items-center gap-2 text-sm text-slate-600">
        <input
          type="checkbox"
          checked={isPrivate}
          onChange={(e) => setIsPrivate(e.target.checked)}
          className="h-4 w-4 rounded border-slate-300 text-primary-600 focus:ring-primary-400"
        />
        ملاحظة داخلية (لا تظهر لولي الأمر)
      </label>
    </Modal>
  );
}

function TransferModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((state) => (state.user?.role === 'ADMIN' || state.user?.role === 'FOUNDER'));
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'request' | 'direct'>('request');
  const [toCircleId, setToCircleId] = useState('');
  const circles = useQuery({ queryKey: ['circles', 'options'], queryFn: async () => (await api.get<Pick<Circle, 'id' | 'name'>[]>('/circles/options')).data, enabled: isAdmin && mode === 'direct' });

  const mutation = useMutation({
    mutationFn: async () => {
      const request = await api.post<{ id: string; synced?: number }>('/transfers/students', { studentId: student.id, reason });
      if (mode === 'direct') {
        if (request.data.synced === 0) throw Object.assign(new Error('حُفظ طلب النقل على الجهاز؛ يلزم الاتصال لتنفيذه مباشرة.'), { localWriteRejected: true });
        try { await api.patch(`/transfers/${request.data.id}/approve`, { toCircleId }); }
        catch (error) { throw Object.assign(new Error(`حُفظ طلب النقل وبقي بانتظار الإدارة: ${apiError(error)}`), { localWriteRejected: true }); }
      }
      return request;
    },
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, mode === 'direct' ? 'تم نقل الطالب إلى الحلقة المختارة' : 'تم إرسال طلب النقل إلى الإدارة');
      queryClient.invalidateQueries({ queryKey: ['transfers'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="طلب نقل الطالب"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={!reason.trim() || (mode === 'direct' && !toCircleId)}
          >
            {mode === 'direct' ? 'نقل الطالب الآن' : 'رفع طلب النقل'}
          </Button>
        </>
      }
    >
      {isAdmin && <Select label="الإجراء" value={mode} onChange={event => setMode(event.target.value as 'request' | 'direct')}><option value="request">رفع طلب نقل للمراجعة</option><option value="direct">نقل الطالب إلى حلقة الآن</option></Select>}
      {isAdmin && mode === 'direct' && <Select label="الحلقة الجديدة" required value={toCircleId} onChange={event => setToCircleId(event.target.value)}><option value="">اختر الحلقة</option>{circles.data?.filter(circle => circle.id !== student.circleId).map(circle => <option key={circle.id} value={circle.id}>{circle.name}</option>)}</Select>}
      <p className="mb-4 rounded-xl bg-slate-50 px-4 py-3 text-xs leading-6 text-slate-500">
        الحلقة الحالية: <span className="font-bold text-slate-700">{student.circle?.name ?? 'غير مسجل'}</span>
        <br />
        {mode === 'direct' ? 'سيُنقل الطالب إلى الحلقة المحددة بعد حفظ الإجراء.' : 'اذكر سبب النقل فقط — الإدارة هي من تحدد الحلقة الجديدة عند اعتماد الطلب.'}
      </p>
      <Textarea
        label="سبب النقل"
        required
        rows={4}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="مثال: مستوى الطالب أعلى من مستوى الحلقة الحالية"
      />
    </Modal>
  );
}

function SuspendModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((state) => (state.user?.role === 'ADMIN' || state.user?.role === 'FOUNDER'));
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'request' | 'direct'>('request');
  const [action, setAction] = useState<SuspensionAction>('SUSPEND');
  const [durationDays, setDurationDays] = useState(14);

  const mutation = useMutation({
    mutationFn: async () => {
      const request = await api.post<{ id: string; synced?: number }>('/suspensions', { studentId: student.id, reason });
      if (mode === 'direct') {
        if (request.data.synced === 0) throw Object.assign(new Error('حُفظ طلب الفصل على الجهاز؛ يلزم الاتصال لتنفيذه مباشرة.'), { localWriteRejected: true });
        try { await api.patch(`/suspensions/${request.data.id}/approve`, { action, ...(action === 'SUSPEND' ? { durationDays } : {}) }); }
        catch (error) { throw Object.assign(new Error(`حُفظ الطلب وبقي بانتظار الإدارة: ${apiError(error)}`), { localWriteRejected: true }); }
      }
      return request;
    },
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, mode === 'direct' ? 'تم تنفيذ الإجراء وحفظه في سجل الطالب' : 'تم إرسال الطلب إلى الإدارة');
      queryClient.invalidateQueries({ queryKey: ['suspensions'] });
      queryClient.invalidateQueries({ queryKey: ['students'] });
      queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title="طلب إيقاف / استبعاد الطالب"
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button
            variant="danger"
            onClick={() => mutation.mutate()}
            loading={mutation.isPending}
            disabled={!reason.trim() || (mode === 'direct' && action === 'SUSPEND' && (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365))}
          >
            {mode === 'direct' ? 'تنفيذ الإجراء الآن' : 'رفع الطلب'}
          </Button>
        </>
      }
    >
      {isAdmin && <Select label="الإجراء" value={mode} onChange={event => setMode(event.target.value as 'request' | 'direct')}><option value="request">رفع طلب للمراجعة</option><option value="direct">اتخاذ قرار وتنفيذه الآن</option></Select>}
      {isAdmin && mode === 'direct' && <><Select label="نوع الإجراء" value={action} onChange={event => setAction(event.target.value as SuspensionAction)}><option value="SUSPEND">إيقاف مؤقت</option><option value="ACTIVITY_PROGRAM">تحويل لبرنامج النشاط</option><option value="PERMANENT">فصل نهائي</option></Select>{action === 'SUSPEND' && <Input label="مدة الإيقاف بالأيام" type="number" min={1} max={365} value={durationDays} onChange={event => setDurationDays(Number(event.target.value))}/>}</>}
      <p className="mb-4 rounded-xl bg-amber-50 px-4 py-3 text-xs leading-6 text-amber-800">
        {mode === 'direct' ? 'سيُنفذ الإجراء المختار بعد حفظ السبب، وسيظهر في سجل الطالب.' : 'اذكر السبب فقط. بعد مراجعة الطلب تختار الإدارة الإجراء المناسب: التحويل إلى برنامج النشاط، أو الإيقاف لمدة تحددها، أو رفض الطلب. وسيُشعَر ولي الأمر بالقرار.'}
      </p>
      <Textarea
        label="سبب الطلب"
        required
        rows={4}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="مثال: الطالب لا يقرأ بعد ويحتاج تهيئة قبل الالتحاق بحلقة"
      />
    </Modal>
  );
}

function EditStudentModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const user = useAuthStore((s) => s.user)!;
  const queryClient = useQueryClient();
  const isAdmin = (user.role === 'ADMIN' || user.role === 'FOUNDER');

  const [form, setForm] = useState({
    fullName: student.fullName,
    code: student.code.replace(/\D/g, ''),
    birthDate: student.birthDate?.slice(0, 10) ?? '',
    nationalId: student.nationalId ?? '',
    fatherNationalId: student.fatherNationalId ?? '',
    address: student.address ?? '',
    guardianName: student.guardianName ?? '',
    guardianPhone: student.guardianPhone ?? '',
    guardianRelation: student.guardianRelation ?? '',
    memorizedParts: student.memorizedParts,
    currentSurah: student.currentSurah ?? '',
    circleId: student.circleId ?? '',
    notes: typeof student.notes === 'string' ? student.notes : '',
  });

  const { data: circles } = useQuery({
    queryKey: ['circles', 'options'],
    queryFn: async () => (await api.get<Pick<Circle, 'id' | 'name' | 'code'>[]>('/circles/options')).data,
    enabled: isAdmin,
  });

  const mutation = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = isAdmin
        ? { ...form, circleId: form.circleId || null }
        : {
            address: form.address,
            notes: form.notes,
            currentSurah: form.currentSurah,
            memorizedParts: form.memorizedParts,
          };
      return api.patch(`/students/${student.id}`, payload);
    },
    onSuccess: (response) => {
      toast.success(response.data?.synced === 0 ? 'تم حفظ التعديل على الجهاز؛ بانتظار إرساله للخادم' : 'تم تحديث بيانات الطالب');
      queryClient.invalidateQueries({ queryKey: ['students'] });
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const [errors, setErrors] = useState<Record<string, string>>({});

  const set = (key: string, value: unknown) => {
    setForm((f) => ({ ...f, [key]: value }));
    setErrors((e) => (e[key] ? { ...e, [key]: '' } : e));
  };

  const submit = () => {
    const next: Record<string, string> = {};
    if (!/^\d{1,9}$/.test(form.code)) next.code = 'رقم الطالب أرقام فقط وبحد أقصى 9 أرقام';
    setErrors(next);
    if (Object.values(next).some(Boolean)) return;
    mutation.mutate();
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="تعديل بيانات الطالب"
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button onClick={submit} loading={mutation.isPending}>
            حفظ التعديلات
          </Button>
        </>
      }
    >
      {!isAdmin && (
        <p className="mb-4 rounded-xl bg-sky-50 px-4 py-3 text-xs text-sky-800">
          يمكنك تعديل بيانات التواصل ومستوى الحفظ فقط. البيانات الإدارية (الاسم، الهوية، الحلقة) من صلاحية الإدارة.
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label="الاسم الكامل"
          value={form.fullName}
          onChange={(e) => set('fullName', e.target.value)}
          disabled={!isAdmin}
          className="sm:col-span-2"
        />
        <div>
          <label className="mb-1.5 block text-sm font-medium text-slate-700">رقم الطالب</label>
          <div className="flex items-start gap-2">
            <div className="min-w-0 flex-1">
              <Input value={form.code} onChange={(e) => set('code', e.target.value.replace(/\D/g, '').slice(0, 9))} error={errors.code} disabled={!isAdmin} dir="ltr" />
            </div>
            {isAdmin && <Button type="button" variant="secondary" size="sm" onClick={() => set('code', `1${new Date().getFullYear()}${String(Math.floor(Math.random() * 10000)).padStart(4, '0')}`)}>توليد رقم طالب</Button>}
          </div>
          <p className="mt-1 text-xs text-slate-500">مثال: 120261234</p>
        </div>
        <Input label="تاريخ الميلاد" type="date" value={form.birthDate} onChange={(e) => set('birthDate', e.target.value)} disabled={!isAdmin} />
        <Input label="رقم الهوية" value={form.nationalId} onChange={(e) => set('nationalId', e.target.value)} disabled={!isAdmin} dir="ltr" />
        {isAdmin && (
          <Select label="الحلقة" value={form.circleId} onChange={(e) => set('circleId', e.target.value)}>
            <option value="">بدون حلقة</option>
            {circles?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
        {isAdmin && (
          <>
            <Input label="رقم هوية ولي الأمر" value={form.fatherNationalId} onChange={(e) => set('fatherNationalId', e.target.value)} dir="ltr" />
            <Input label="اسم ولي الأمر" value={form.guardianName} onChange={(e) => set('guardianName', e.target.value)} />
            <Input label="جوال ولي الأمر" value={form.guardianPhone} onChange={(e) => set('guardianPhone', e.target.value)} dir="ltr" />
            <Input label="صلة القرابة" value={form.guardianRelation} onChange={(e) => set('guardianRelation', e.target.value)} />
          </>
        )}
        <Input label="العنوان" value={form.address} onChange={(e) => set('address', e.target.value)} />
        <Input
          label="الأجزاء المحفوظة"
          type="number"
          min={0}
          max={30}
          value={form.memorizedParts}
          step="0.5"
          onChange={(e) => set('memorizedParts', Number(e.target.value))}
        />
        <Input label="السورة الحالية" value={form.currentSurah} onChange={(e) => set('currentSurah', e.target.value)} />
        <Textarea label="ملاحظات" value={form.notes} onChange={(e) => set('notes', e.target.value)} className="sm:col-span-2" />
      </div>
    </Modal>
  );
}

// ============================================================================
// POINTS TAB
// ============================================================================

function PointsTab({ student, canManage }: { student: Student; canManage: boolean }) {
  const queryClient = useQueryClient();
  const confirm = useConfirm();
  const [surah, setSurah] = useState('');
  const [points, setPoints] = useState(10);

  const { data: surahs } = useQuery({
    queryKey: ['recitations', 'surahs'],
    queryFn: async () =>
      (await api.get<{ number: number; name: string; ayahs: number }[]>('/recitations/surahs')).data,
    staleTime: Infinity,
  });

  const award = useMutation({
    mutationFn: () => api.post(`/students/${student.id}/surahs`, { surah, points }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم تسجيل إتمام السورة ومنح نقاطها');
      setSurah('');
      queryClient.invalidateQueries({ queryKey: ['students', student.id] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const removeSurah = useMutation({
    mutationFn: (completionId: string) =>
      api.delete(`/students/${student.id}/surahs/${completionId}`),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم حذف السجل');
      queryClient.invalidateQueries({ queryKey: ['students', student.id] });
    },
    onError: (error) => toast.error(apiError(error)),
  });

  const p = student.points;
  const completed = student.surahCompletions ?? [];
  const awardedNames = new Set(completed.map((c) => c.surah));

  return (
    <div className="space-y-4">
      <Card title="رصيد النقاط" subtitle="نقطة لكل آية، ناقص نقطة لكل خطأ، وربع نقطة لكل تنبيه">
        <div className="mb-5 rounded-2xl bg-gradient-to-l from-gold-50 to-white px-5 py-6 text-center">
          <p className="text-xs font-semibold text-gold-800">إجمالي النقاط</p>
          <p className="numeric mt-1 text-4xl font-extrabold text-gold-700">
            {p?.total ?? student.totalPoints ?? 0}
          </p>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <PointStat label="من التسميع" value={p?.fromRecitations ?? 0} tone="text-emerald-700" />
          <PointStat label="من إتمام السور" value={p?.fromSurahs ?? 0} tone="text-primary-700" />
          <PointStat label="آيات مُسمّعة" value={p?.verses ?? 0} tone="text-sky-700" />
          <PointStat label="جلسات التسميع" value={p?.sessions ?? 0} tone="text-slate-700" />
          <PointStat label="مجموع الأخطاء" value={p?.mistakes ?? 0} tone="text-red-600" />
          <PointStat label="مجموع التنبيهات" value={p?.warnings ?? 0} tone="text-amber-600" />
          <PointStat label="سور مكتملة" value={p?.surahsCompleted ?? completed.length} tone="text-purple-700" />
        </div>
      </Card>

      <Card
        title="السور المكتملة"
        subtitle="تُمنح نقاط إضافية عن كل سورة يتم إتمام حفظها"
        padded={false}
      >
        {canManage && (
          <div className="flex flex-wrap items-end gap-3 border-b border-slate-100 px-5 py-4">
            <Select
              label="السورة"
              value={surah}
              onChange={(e) => setSurah(e.target.value)}
              className="min-w-[200px] flex-1"
            >
              <option value="">اختر السورة</option>
              {(surahs ?? [])
                .filter((x) => !awardedNames.has(x.name))
                .map((x) => (
                  <option key={x.number} value={x.name}>
                    {x.name}
                  </option>
                ))}
            </Select>
            <Input
              label="النقاط"
              type="number"
              min={0}
              value={points}
              onChange={(e) => setPoints(Number(e.target.value))}
              className="w-28"
            />
            <Button disabled={!surah} loading={award.isPending} onClick={() => award.mutate()}>
              منح النقاط
            </Button>
          </div>
        )}

        {completed.length === 0 ? (
          <EmptyState title="لا توجد سور مكتملة بعد" icon={<IconBook size={24} />} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {completed.map((c) => (
              <li key={c.id} className="flex items-center justify-between px-5 py-3">
                <div>
                  <span className="font-semibold text-slate-700">سورة {c.surah}</span>
                  <span className="block text-xs text-slate-400">{formatDate(c.completedAt)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <Badge className="bg-gold-100 text-gold-800">
                    <span className="numeric">+{c.points}</span>
                  </Badge>
                  {canManage && (
                    <button
                      onClick={async () => {
                        const ok = await confirm({
                          title: 'حذف السجل',
                          message: `سيتم سحب ${c.points} نقطة الممنوحة عن سورة ${c.surah}.`,
                          confirmLabel: 'حذف',
                          variant: 'danger',
                        });
                        if (ok) removeSurah.mutate(c.id);
                      }}
                      className="rounded-lg p-1.5 text-slate-300 transition hover:bg-red-50 hover:text-red-600"
                    >
                      <IconTrash size={15} />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}

function PointStat({ label, value, tone }: { label: string; value: number; tone: string }) {
  return (
    <div className="rounded-xl bg-slate-50 px-4 py-3">
      <p className="text-xs text-slate-400">{label}</p>
      <p className={`numeric mt-0.5 text-xl font-extrabold ${tone}`}>{value}</p>
    </div>
  );
}

// ============================================================================
// COURSES TAB
// ============================================================================

function CoursesTab({ student }: { student: Student }) {
  const courses = student.courses ?? [];
  const current = courses.filter((c) => c.isCurrent);
  const past = courses.filter((c) => !c.isCurrent);

  if (courses.length === 0) {
    return (
      <EmptyState
        title="غير مسجل في أي دورة"
        message="الدورات التعليمية مسار مستقل عن حلقات التحفيظ، ويمكن تسجيل الطالب فيها من صفحة الدورة."
        icon={<IconBook size={24} />}
      />
    );
  }

  return (
    <div className="space-y-4">
      {current.length > 0 && (
        <Card title="الدورات الحالية" padded={false}>
          <ul className="divide-y divide-slate-100">
            {current.map((c) => (
              <li key={c.enrollmentId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <Link to={`/courses/${c.id}`} className="font-semibold text-slate-800 hover:text-primary-700">
                    {c.name}
                  </Link>
                  <span className="block text-xs text-slate-400">
                    {c.instructor?.fullName ?? c.instructorName ?? 'بدون محاضر محدد'}
                    {c.startDate ? ` — من ${formatDate(c.startDate)}` : ''}
                  </span>
                </div>
                <Badge className={COURSE_TYPE_COLORS[c.type]}>{COURSE_TYPE_LABELS[c.type]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {past.length > 0 && (
        <Card title="دورات سابقة" padded={false}>
          <ul className="divide-y divide-slate-100">
            {past.map((c) => (
              <li key={c.enrollmentId} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <Link to={`/courses/${c.id}`} className="text-slate-600 hover:text-primary-700">
                    {c.name}
                  </Link>
                  <span className="block text-xs text-slate-400">
                    {c.endedAt ? `انتهى في ${formatDate(c.endedAt)}` : 'منتهية'}
                  </span>
                </div>
                <Badge className="bg-slate-100 text-slate-600">{COURSE_TYPE_LABELS[c.type]}</Badge>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

// ============================================================================
// PREPARATIONS TAB
// ============================================================================

function PreparationsTab({ student, canManage }: { student: Student; canManage: boolean }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);

  const { data } = useQuery({
    queryKey: ['preparations', student.id],
    queryFn: async () =>
      (
        await api.get<PaginatedResponse<PreparationAssignment>>('/preparations', {
          params: { studentId: student.id, limit: 50 },
        })
      ).data,
  });

  const complete = useMutation({
    mutationFn: ({ id, done }: { id: string; done: boolean }) =>
      api.patch(`/preparations/${id}/${done ? 'complete' : 'reopen'}`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['preparations', student.id] }),
    onError: (error) => toast.error(apiError(error)),
  });

  const rows = data?.data ?? [];

  return (
    <>
      <Card
        title="تكاليف التحضير"
        subtitle="يُشعَر ولي الأمر فور إنشاء التكليف"
        action={
          canManage && (
            <Button size="sm" icon={<IconPlus size={15} />} onClick={() => setOpen(true)}>
              تكليف جديد
            </Button>
          )
        }
        padded={false}
      >
        {rows.length === 0 ? (
          <EmptyState title="لا توجد تكاليف" icon={<IconBook size={24} />} />
        ) : (
          <ul className="divide-y divide-slate-100">
            {rows.map((prep) => (
              <li key={prep.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
                <div className="min-w-0">
                  <span className="block font-semibold text-slate-700">
                    {prep.fromSurah} <span className="numeric text-slate-400">({prep.fromAyah})</span>
                    {' — '}
                    {prep.toSurah} <span className="numeric text-slate-400">({prep.toAyah})</span>
                  </span>
                  <span className="block text-xs text-slate-400">
                    {prep.teacher?.user.fullName ?? '—'}
                    {prep.dueDate ? ` — للتسميع بتاريخ ${formatDate(prep.dueDate)}` : ''}
                  </span>
                  {prep.note && <span className="mt-1 block text-xs text-slate-500">{prep.note}</span>}
                </div>
                <div className="flex items-center gap-2">
                  <Badge
                    className={
                      prep.completedAt ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }
                  >
                    {prep.completedAt ? 'تم التسميع' : 'قيد التحضير'}
                  </Badge>
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => complete.mutate({ id: prep.id, done: !prep.completedAt })}
                    >
                      {prep.completedAt ? 'إعادة فتح' : 'تم'}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {open && <PreparationModal student={student} onClose={() => setOpen(false)} />}
    </>
  );
}

function PreparationModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    fromSurah: 'البقرة',
    fromAyah: 1,
    toSurah: 'البقرة',
    toAyah: 20,
    note: '',
    dueDate: '',
  });
  const [error, setError] = useState('');

  const { data: surahs } = useQuery({
    queryKey: ['recitations', 'surahs'],
    queryFn: async () =>
      (await api.get<{ number: number; name: string; ayahs: number }[]>('/recitations/surahs')).data,
    staleTime: Infinity,
  });

  const mutation = useMutation({
    mutationFn: () =>
      api.post('/preparations', {
        studentId: student.id,
        ...form,
        note: form.note || undefined,
        dueDate: form.dueDate || undefined,
      }),
    onSuccess: (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, 'تم إنشاء التكليف وإشعار ولي الأمر');
      queryClient.invalidateQueries({ queryKey: ['preparations', student.id] });
      onClose();
    },
    onError: (err) => setError(apiError(err)),
  });

  const set = (key: string, value: unknown) => {
    setForm((f) => ({ ...f, [key]: value }));
    setError('');
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="تكليف تحضير"
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            إلغاء
          </Button>
          <Button onClick={() => mutation.mutate()} loading={mutation.isPending}>
            إرسال التكليف
          </Button>
        </>
      }
    >
      {error && (
        <div className="mb-4 rounded-xl border border-red-100 bg-red-50 px-4 py-3 text-xs text-red-700">
          {error}
        </div>
      )}
      <p className="mb-4 rounded-xl bg-sky-50 px-4 py-3 text-xs leading-6 text-sky-800">
        سيصل ولي أمر الطالب إشعار بأن ابنه لديه تحضير من الآية المحددة إلى الآية المحددة، ليجهّزه
        للتسميع القادم.
      </p>

      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="من سورة" value={form.fromSurah} onChange={(e) => set('fromSurah', e.target.value)}>
          {(surahs ?? []).map((x) => (
            <option key={x.number} value={x.name}>
              {x.name}
            </option>
          ))}
        </Select>
        <Input
          label="من آية"
          type="number"
          min={1}
          value={form.fromAyah}
          onChange={(e) => set('fromAyah', Number(e.target.value))}
        />
        <Select label="إلى سورة" value={form.toSurah} onChange={(e) => set('toSurah', e.target.value)}>
          {(surahs ?? []).map((x) => (
            <option key={x.number} value={x.name}>
              {x.name}
            </option>
          ))}
        </Select>
        <Input
          label="إلى آية"
          type="number"
          min={1}
          value={form.toAyah}
          onChange={(e) => set('toAyah', Number(e.target.value))}
        />
        <Input
          label="موعد التسميع"
          type="date"
          value={form.dueDate}
          onChange={(e) => set('dueDate', e.target.value)}
          className="sm:col-span-2"
        />
      </div>
      <Textarea
        label="تعليمات (اختياري)"
        className="mt-4"
        value={form.note}
        onChange={(e) => set('note', e.target.value)}
      />
    </Modal>
  );
}


function StudentExamRequestModal({ student, onClose }: { student: Student; onClose: () => void }) {
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((state) => (state.user?.role === 'ADMIN' || state.user?.role === 'FOUNDER'));
  const [sectionIds, setSectionIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [mode, setMode] = useState<'request' | 'direct'>('request');
  const [committeeId, setCommitteeId] = useState('');
  const committees = useQuery({ queryKey: ['examCommittees'], queryFn: async () => (await api.get<Array<{ id: string; number: string; heldAt: string; location: string }>>('/examCommittees')).data, enabled: isAdmin && mode === 'direct' });

  const eligibilityQuery = useQuery({
    queryKey: ['exams', 'eligibility', student.id],
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${student.id}`)).data,
  });

  const progression = eligibilityQuery.data?.progression ?? [];
  const firstAvailable = progression.findIndex((item) => item.eligible);
  const remaining = firstAvailable < 0 ? [] : progression.slice(firstAvailable);
  const nextBlockEnd = remaining.findIndex((item) => item.isPassed || item.hasOpenRequest);
  const selectable = nextBlockEnd < 0 ? remaining : remaining.slice(0, nextBlockEnd);

  const mutation = useMutation({
    mutationFn: async () => {
      const request = await api.post<{ id: string; synced?: number }>('/exams/requests', { studentId: student.id, sectionIds, note: note || undefined });
      if (mode === 'direct') {
        if (request.data.synced === 0) throw Object.assign(new Error('حُفظ طلب الاختبار على الجهاز؛ يلزم الاتصال لجدولته مباشرة.'), { localWriteRejected: true });
        const committee = committees.data?.find(item => item.id === committeeId);
        if (!committee) throw Object.assign(new Error('اختر لجنة اختبار صالحة.'), { localWriteRejected: true });
        try { await api.post(`/exams/requests/${request.data.id}/schedule`, { committeeId, scheduledAt: committee.heldAt, location: committee.location || undefined }); }
        catch (error) { throw Object.assign(new Error(`حُفظ طلب الاختبار وبقي بانتظار الجدولة: ${apiError(error)}`), { localWriteRejected: true }); }
      }
      return request;
    },
    onSuccess: async (_offlineWriteResult) => {
      notifyWriteSuccess(_offlineWriteResult, mode === 'direct' ? 'تم اختيار اللجنة وجدولة الاختبار' : 'تم تقديم طلب الاختبار وحفظه');
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['exams'] }),
        queryClient.invalidateQueries({ queryKey: ['students', student.id] }),
        queryClient.invalidateQueries({ queryKey: ['students', student.id, 'history'] }),
      ]);
      onClose();
    },
    onError: (error) => toast.error(apiError(error)),
  });

  return (
    <Modal
      open
      onClose={onClose}
      title={`طلب اختبار — ${student.fullName}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>إلغاء</Button>
          <Button
            loading={mutation.isPending}
            disabled={!sectionIds.length || eligibilityQuery.isLoading || !selectable.length || (mode === 'direct' && !committeeId)}
            onClick={() => mutation.mutate()}
          >
            {mode === 'direct' ? 'جدولة الاختبار' : `رفع طلب الاختبار (${sectionIds.length})`}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {isAdmin && <Select label="الإجراء" value={mode} onChange={event => setMode(event.target.value as 'request' | 'direct')}><option value="request">رفع طلب اختبار للمراجعة</option><option value="direct">اختيار لجنة وجدولة الاختبار</option></Select>}
        {isAdmin && mode === 'direct' && <Select label="لجنة الاختبار" required value={committeeId} onChange={event => setCommitteeId(event.target.value)}><option value="">اختر اللجنة</option>{committees.data?.map(committee => <option key={committee.id} value={committee.id}>لجنة {committee.number} · {formatDateShort(committee.heldAt)} · {committee.location}</option>)}</Select>}
        <p className="text-sm text-slate-500">اختر المقررات المطلوبة. سيُحفظ الطلب ويظهر في طلبات الاختبار بملف الطالب وقسم الاختبارات.</p>
        {eligibilityQuery.isLoading ? <LoadingState rows={3} /> : !selectable.length ? (
          <p className="rounded-lg bg-slate-50 p-3 text-sm text-slate-500">لا توجد مقررات متاحة للطلب حالياً. تحقق من تسلسل الاختبارات أو من وجود طلب قائم.</p>
        ) : (
          <div className="max-h-64 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
            {selectable.map((item) => (
              <label key={item.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm hover:bg-slate-50">
                <input
                  type="checkbox"
                  checked={sectionIds.includes(item.id)}
                  onChange={(event) => setSectionIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))}
                />
                <span>{item.name}</span>
                <span className="mr-auto text-xs text-slate-400">{item.kind === 'HIZB' ? 'حزب' : 'جزء'}</span>
              </label>
            ))}
          </div>
        )}
        <Textarea label="ملاحظات (اختياري)" value={note} onChange={(event) => setNote(event.target.value)} />
      </div>
    </Modal>
  );
}
