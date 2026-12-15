import { Link, useLocation } from 'react-router-dom';
import { IconDashboard, IconSettings, IconUser, IconPost, IconSchool } from '@/components/ui/Icons';
import { activeMobileSection, type MobileSection } from '@/lib/mobile-navigation';
import { useAuthStore } from '@/store/auth';

const items = [
  { section: 'home', to: '/dashboard', label: 'الرئيسية', Icon: IconDashboard },
  { section: 'posts', to: '/community', label: 'المنشورات', Icon: IconPost },
  { section: 'school', to: '/community/school', label: 'المدرسة', Icon: IconSchool },
  { section: 'profile', to: '/profile', label: 'ملفي الشخصي', Icon: IconUser },
  { section: 'settings', to: '/profile/settings', label: 'الإعدادات', Icon: IconSettings },
] satisfies Array<{ section: MobileSection; to: string; label: string; Icon: typeof IconDashboard }>;

export default function MobileNavigation() {
  const { pathname } = useLocation();
  const userId = useAuthStore(state => state.user?.id);
  const active = activeMobileSection(pathname, userId);
  return <nav aria-label="التنقل الرئيسي للجوال" className="mobile-navigation school-mobile-navigation" dir="rtl">
    {items.map(({ section, to, label, Icon }) => <Link key={section} to={to}
      aria-current={section === active ? 'page' : undefined}>
      <Icon aria-hidden="true" size={21} /><span>{label}</span>
    </Link>)}
  </nav>;
}
