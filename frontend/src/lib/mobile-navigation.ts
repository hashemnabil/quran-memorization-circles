import type { Role } from '../types';

const home = { to: '/', label: 'الرئيسية', icon: 'home' } as const;
const settings = { to: '/profile/settings', label: 'الإعدادات', icon: 'settings' } as const;
const mushaf = { to: '/mushaf', label: 'المصحف', icon: 'book' } as const;
const chat = { to: '/chat', label: 'المحادثات', icon: 'chat', related: '/community' } as const;
const staff = [
  home,
  { to: '/students', label: 'الطلاب', icon: 'students' },
  { to: '/circles', label: 'الحلقات', icon: 'circles' },
  { to: '/reports', label: 'التقارير', icon: 'report', related: ['/documents', '/certificates-admin'] },
  settings,
] as const;
const general = [
  home,
  { to: '/community', label: 'المنشورات', icon: 'post' },
  { to: '/community/school', label: 'المدرسة', icon: 'school' },
  { to: '/community/users/me', label: 'ملفي الشخصي', icon: 'profile', related: '/profile' },
  settings,
] as const;
const tabs = {
  STUDENT: [home, { to: '/student', label: 'ملفي الدراسي', icon: 'profile', related: '/my-files' }, mushaf, chat, settings],
  TEACHER: [
    home,
    { to: '/attendance', label: 'الحضور', icon: 'report' },
    { to: '/recitations', label: 'التسميع', icon: 'recitations' },
    mushaf,
    settings,
  ],
  ADMIN: staff,
  FOUNDER: staff,
  SUPERVISOR: staff,
  SUPPORT: general,
  EXAM_COMMITTEE: general,
} as const satisfies Record<Role, readonly { to: string; label: string; icon: string; related?: string | readonly string[] }[]>;

export function mobileNavigationFor(role: Role) {
  return tabs[role];
}

export function activeMobileTab(role: Role, pathname: string) {
  const path = pathname.replace(/\/+$/, '') || '/';
  const items = mobileNavigationFor(role);
  const exact = items.findIndex(item => item.to === path);
  if (exact >= 0) return exact;
  const matches = items.flatMap((item, index) => {
    const related = 'related' in item ? item.related : [];
    return [item.to, ...[related].flat()]
      .filter(to => path === to || (to !== '/' && path.startsWith(to + '/')))
      .map(to => ({ index, length: to.length }));
  });
  return matches.sort((a, b) => b.length - a.length)[0]?.index ?? -1;
}
