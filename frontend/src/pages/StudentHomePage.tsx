import { Link, Navigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import PrayerCard from '@/components/PrayerCard';
import HonorRoll, { CircleHonorRoll } from '@/components/HonorRoll';
import { ErrorState, LoadingState, PageHeader, StatCard } from '@/components/ui';
import { IconAward, IconBook, IconClipboard, IconTrendUp } from '@/components/ui/Icons';
import { api } from '@/lib/api';
import { formatDateTime, formatParts } from '@/lib/format';
import type { Exam, ExamEligibility } from '@/types';
import { useAuthStore } from '@/store/auth';

export default function StudentHomePage() {
  const user = useAuthStore((state) => state.user);
  const student = useQuery({
    queryKey: ['student', 'me'],
    enabled: !user?.mustChangePassword,
    queryFn: async () => (await api.get('/students/me')).data,
  });
  const exams = useQuery({
    queryKey: ['student', 'me', 'history'], enabled: Boolean(student.data?.id),
    queryFn: async () => (await api.get<{ exams: Exam[] }>('/students/me/history')).data,
  });
  const eligibility = useQuery({
    queryKey: ['exams', 'eligibility', student.data?.id], enabled: Boolean(student.data?.id),
    queryFn: async () => (await api.get<ExamEligibility>(`/exams/eligibility/${student.data.id}`)).data,
  });
  const nextExam = exams.data?.exams?.filter(exam => exam.status === 'SCHEDULED')
    .sort((left, right) => Date.parse(left.scheduledAt) - Date.parse(right.scheduledAt))[0];
  const available = eligibility.data?.path?.find(stage => stage.status === 'AVAILABLE');
  const school = useQuery({
    queryKey: ['dashboard', 'overview'], enabled: !user?.mustChangePassword,
    queryFn: async () => (await api.get<{ schoolStats?: { students: number; circles: number } }>('/dashboard/overview')).data,
  });

  if (user?.mustChangePassword) return <Navigate to="/student" replace />;

  return (
    <>
      <PageHeader
        title={`أهلًا بك${student.data?.fullName || user?.fullName ? ` يا ${student.data?.fullName ?? user?.fullName}` : ''}`}
        subtitle="رحلتك مع القرآن مستمرة؛ اجعل لك اليوم وردًا وإنجازًا جديدًا."
      />

      <PrayerCard />

      <nav className="student-practice-links" aria-label="التعلم والمتابعة">
        <Link to="/student#student-plans"><IconBook size={22} /><strong>الحفظ والمراجعة</strong><span>خطتي وتقدمي</span></Link>
        <Link to="/student#student-exams"><IconClipboard size={22} /><strong>الاختبارات</strong>
          <span>{nextExam ? formatDateTime(nextExam.scheduledAt) : available?.name ?? 'مسار الاختبارات'}</span></Link>
        <Link to="/mushaf"><IconBook size={22} /><strong>المصحف الإلكتروني</strong><span>متابعة القراءة</span></Link>
        <Link to="/student/achievements"><IconAward size={22} /><strong>قلبي القرآني</strong><span>الإنجازات</span></Link>
      </nav>

      {student.isLoading ? <LoadingState rows={2} /> : student.isError || !student.data ? (
        <ErrorState message="تعذر تحميل إحصائياتك" onRetry={() => student.refetch()} />
      ) : (
        <section className="my-5 grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="إحصائياتي">
          <StatCard label="نسبة الحضور" value={`${student.data.attendanceSummary?.attendanceRate ?? 0}%`} icon={<IconClipboard size={22} />} />
          <StatCard label="النقاط" value={student.data.points?.total ?? student.data.totalPoints ?? 0} icon={<IconTrendUp size={22} />} tone="amber" />
          <StatCard label="الأجزاء المحفوظة" value={formatParts(student.data.memorizedParts ?? 0)} icon={<IconBook size={22} />} tone="sky" />
          <StatCard label="الاختبارات المجتازة" value={student.data.examSummary?.passed ?? 0} icon={<IconAward size={22} />} tone="emerald" />
        </section>
      )}

      <section className="grid items-start gap-3 xl:grid-cols-2" aria-label="لوحات الشرف">
        <HonorRoll />
        <CircleHonorRoll />
      </section>
      {school.data?.schoolStats && <dl className="school-metrics my-4" aria-label="إحصائيات المدرسة">
        <div><dt>طلاب المدرسة</dt><dd>{school.data.schoolStats.students}</dd></div>
        <div><dt>حلقات المدرسة</dt><dd>{school.data.schoolStats.circles}</dd></div>
      </dl>}
    </>
  );
}
