import { lazy } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader, Select } from '@/components/ui';
import { canOpenPath, reportDestinations } from '@/config/navigation';
import { useAuthStore } from '@/store/auth';
import ReportsPage from './ReportsPage';

const CertificatesAdminPage = lazy(() => import('./CertificatesAdminPage'));
const supervisorLinks = [
  { to: '/attendance', label: 'سجل الحضور والغياب' },
  { to: '/recitations', label: 'سجل التسميع اليومي' },
  { to: '/exams', label: 'الاختبارات والنتائج' },
];

export default function ReportsHubPage() {
  const role = useAuthStore(state => state.user?.role);
  const [params, setParams] = useSearchParams();
  if (!role) return null;
  if (role === 'SUPERVISOR') {
    return <>
      <PageHeader title="التقارير" />
      <nav aria-label="سجلات المتابعة" className="grid gap-3 sm:grid-cols-3">
        {supervisorLinks.filter(item => canOpenPath(role, item.to)).map(item =>
          <Link key={item.to} to={item.to} className="card block p-4 font-bold text-primary-800 hover:bg-primary-50">{item.label}</Link>
        )}
      </nav>
    </>;
  }

  const options = reportDestinations.filter(item => canOpenPath(role, item.to)).map(item => ({
    ...item, value: item.to.split('/').at(-1)!,
  }));
  const legacyType = params.get('type');
  const requested = params.get('document') ?? (legacyType === 'courseStudents' ? 'course-students' : legacyType === 'courseAttendance' ? 'course-attendance' : legacyType);
  const selected = options.find(item => item.value === requested) ?? options[0];
  if (!selected) return null;

  return <>
    <section aria-label="اختيار التقرير" className="card mb-4 p-4">
      <Select label="التقارير والشهادات" value={selected.value} onChange={event => setParams({ document: event.target.value })}>
        {options.map(item => <option key={item.value} value={item.value}>{item.label}</option>)}
      </Select>
    </section>
    {selected.to === '/certificates-admin'
      ? <CertificatesAdminPage />
      : <ReportsPage key={params.toString()} preset={params.has('document') || !legacyType ? selected.value : undefined} showTypes={false} />}
  </>;
}
