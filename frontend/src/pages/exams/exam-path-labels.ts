import type { ExamPathStatus, ExamRequestStatus } from '@/types';

export const examPathLabels: Record<ExamPathStatus, string> = {
  PASSED: 'مجتاز',
  ADMIN_PASSED: 'مجتاز إدارياً',
  SKIPPED: 'متجاوز إدارياً',
  AVAILABLE: 'متاح للتقديم',
  PENDING: 'طلب قائم',
  CLOSED: 'مغلق',
};

export const examRequestLabels: Record<ExamRequestStatus, string> = {
  PENDING: 'بانتظار المراجعة',
  SCHEDULED: 'مقبول ومجدول',
  REJECTED: 'مرفوض',
  CANCELLED: 'أُلغي',
  COMPLETED: 'مكتمل',
};
