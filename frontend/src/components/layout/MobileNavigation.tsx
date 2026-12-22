import { Link, useLocation } from 'react-router-dom';
import { IconDashboard, IconSettings, IconUser, IconPost, IconSchool } from '@/components/ui/Icons';
import { activeMobileSection, type MobileSection } from '@/lib/mobile-navigation';
import { useAuthStore } from '@/store/auth';

const items = [
  { section: 'home', to: '/app', label: 'الرئيسية', Icon: IconDashboard },
  { section: 'posts', to: '/community', label: 'المنشورات', Icon: IconPost },
  { section: 'school', to: '/community/school', label: 'المدرسة', Icon: IconSchool },
  { section: 'profile', to: '/profile', label: 'ملفي الشخصي', Icon: IconUser },
  { section: 'settings', to: '/profile/settings', label: 'الإعدادات', Icon: IconSettings },
] satisfies Array<{ section: MobileSection; to: string; label: string; Icon: typeof IconDashboard }>;

export default function MobileNavigation() {
  const { pathname } = useLocation();
  const userId = useAuthStore(state => state.user?.id);
  const supervisor = useAuthStore(state => state.user?.role === 'SUPERVISOR');
  const active = activeMobileSection(pathname, userId);
  const visible = supervisor ? [
    { to: '/circles', label: 'الحلقات', Icon: IconSchool },
    { to: '/students', label: 'بيانات الطلاب', Icon: IconUser },
    { to: '/students/achievements', label: 'الإنجازات', Icon: IconPost },
  ] : items;
  return <nav aria-label="التنقل الرئيسي للجوال" className="mobile-navigation school-mobile-navigation" dir="rtl">
    {visible.map(item => <Link key={item.to} to={item.to}
      aria-current={('section' in item ? item.section === active : pathname === item.to) ? 'page' : undefined}>
      <item.Icon aria-hidden="true" size={21} /><span>{item.label}</span>
    </Link>)}
  </nav>;
}
