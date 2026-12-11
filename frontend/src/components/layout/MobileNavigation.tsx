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
  return <nav aria-label="التنقل الرئيسي للجوال" className="mobile-navigation mobile-navigation-sliding grid grid-cols-5 gap-0 px-2 lg:hidden" dir="rtl">
    <span aria-hidden="true" className="mobile-navigation-pill" style={{ insetInlineStart: `calc(8px + (100% - 16px) * ${Math.max(0, activeIndex)} / 5)`, opacity: activeIndex < 0 ? 0 : 1 }} />
    {items.map((item, index) => {
      const Icon = icons[item.icon];
      const active = activeIndex === index;
      return <Link key={item.to} to={item.to} aria-current={active ? 'page' : undefined} className={`mobile-navigation-item mobile-navigation-sliding-item min-w-0 px-0.5 text-center ${active ? 'mobile-navigation-active' : ''}`}>
        <span className="mobile-navigation-icon" aria-hidden="true"><Icon /></span>
        <span className="block w-full truncate text-[10px] sm:text-xs">{item.label}</span>
      </Link>;
    })}
  </nav>;
}
