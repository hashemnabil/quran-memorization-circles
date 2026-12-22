export const SCHOOL_TIME_ZONE = 'Asia/Gaza';

const dateFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: SCHOOL_TIME_ZONE, calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit',
});

/** SQL date-only fields store a calendar day at midnight UTC. */
export function schoolCalendarDate(now = new Date()): Date {
  const parts = Object.fromEntries(dateFormatter.formatToParts(now).map(part => [part.type, part.value]));
  return new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00.000Z`);
}
