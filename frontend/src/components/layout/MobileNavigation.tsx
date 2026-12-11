import { Link, useLocation } from 'react-router-dom';
import { IconBook, IconChat, IconCircleGroup, IconClipboard, IconDashboard, IconGraduation, IconPost, IconSchool, IconSettings } from '@/components/ui/Icons';
import { activeMobileTab, mobileNavigationFor } from '@/lib/mobile-navigation';
import { useAuthStore } from '@/store/auth';

const icons = {
  home: IconDashboard, settings: IconSettings, book: IconBook, chat: IconChat,
  profile: IconGraduation, students: IconGraduation, circles: IconCircleGroup,
  report: IconClipboard, recitations: IconBook, post: IconPost, school: IconSchool,
};

export default function MobileNavigation() {
  const { pathname } = useLocation();
  const role = useAuthStore(state => state.user?.role);
  if (!role) return null;

  const items = mobileNavigationFor(role);
  const activeIndex = activeMobileTab(role, pathname);
  return <nav aria-label="التنقل الرئيسي للجوال" className="mobile-navigation school-mobile-navigation" dir="rtl">
    {items.map((item, index) => {
      const Icon = icons[item.icon];
      const active = activeIndex === index;
      return <Link key={item.to} to={item.to} aria-current={active ? 'page' : undefined}>
        <Icon aria-hidden="true" size={21} />
        <span className="block w-full truncate">{item.label}</span>
      </Link>;
    })}
  </nav>;
}
