export const schoolRoutes = [
  "home",
  "about",
  "programs",
  "program-detail",
  "staff",
  "staff-detail",
  "news",
  "news-detail",
  "events",
  "gallery",
  "album-detail",
  "achievements",
  "story-detail",
  "reviews",
  "kids",
  "game",
  "library",
  "resource-detail",
  "donate",
  "campaign-detail",
  "services",
  "apply",
  "apply-form",
  "apply-success",
  "track",
  "verify",
  "contact",
  "support",
  "privacy",
  "login",
  "admin",
  "admin-content",
  "admin-publishing",
  "admin-pages",
  "admin-builder",
  "admin-media",
  "admin-programs",
  "admin-staff",
  "admin-news",
  "admin-events",
  "admin-achievements",
  "admin-kids",
  "admin-forms",
  "admin-form-builder",
  "admin-applications",
  "admin-application",
  "admin-reviews",
  "admin-donations",
  "admin-certificates",
  "admin-support",
  "admin-newsletter",
  "admin-settings",
  "admin-preview",
  "admin-profile",
  "admin-stats",
  "admin-payment",
  "guide"
] as const;

export function schoolPath(id: string): string {
  if (id === "home") return "/";
  if (id === "login") return "/login";
  if (id === "admin") return "/admin/website";
  if (id.startsWith("admin-")) return "/admin/website/" + id.slice(6);
  return "/website/" + id;
}

export const publicPageLabels = {
  about: 'من نحن', programs: 'البرامج', staff: 'الكادر التعليمي',
  news: 'الأخبار', events: 'الفعاليات', gallery: 'معرض الوسائط',
  achievements: 'الإنجازات', reviews: 'آراء الزوار', kids: 'عالم الطفل',
  library: 'المكتبة القرآنية', donate: 'ساهم معنا', services: 'الخدمات الإلكترونية',
  apply: 'طلب الالتحاق', track: 'متابعة الطلب', verify: 'التحقق من الشهادات',
  contact: 'تواصل معنا', support: 'الدعم الفني', privacy: 'سياسة الخصوصية',
} as const;
const parentPages: Record<string, string> = {
  'program-detail': 'programs', 'staff-detail': 'staff', 'news-detail': 'news',
  'album-detail': 'gallery', 'story-detail': 'achievements', game: 'kids',
  'resource-detail': 'library', 'campaign-detail': 'donate', 'apply-form': 'apply',
  'apply-success': 'apply',
};
const hiddenByDefault = new Set(['kids', 'library', 'verify']);
export function isSchoolPageVisible(route: string, config?: { pageVisibility?: { route: string; visible: boolean }[] } | null): boolean {
  const page = parentPages[route] ?? route;
  return config?.pageVisibility?.find(item => item.route === page)?.visible ?? !hiddenByDefault.has(page);
}
