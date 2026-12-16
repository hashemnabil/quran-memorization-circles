export const GAZA_ZONE = 'Asia/Gaza';

const inputFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: GAZA_ZONE, calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function toGazaInputDateTime(value?: string | Date | null): string {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(inputFormatter.formatToParts(date).map(part => [part.type, part.value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

/** Convert a datetime-local wall time independently of the device time zone. */
export function gazaDateTimeToIso(value: string, original?: string | null): string {
  const wall = Date.parse(`${value}Z`);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) || !Number.isFinite(wall)
      || new Date(wall).toISOString().slice(0, 16) !== value) {
    throw new Error('أدخل تاريخاً ووقتاً صالحين بتوقيت غزة');
  }
  if (original && toGazaInputDateTime(original) === value) return new Date(original).toISOString();

  // Compare offsets on both sides of a potential daylight-saving transition.
  const day = 86_400_000;
  const matches = [wall - day, wall + day].map(sample => {
    const displayed = Date.parse(`${toGazaInputDateTime(new Date(sample))}Z`);
    return new Date(wall - (displayed - sample));
  }).filter(date => toGazaInputDateTime(date) === value);
  if (!matches.length) throw new Error('هذا الوقت غير متاح بتوقيت غزة بسبب تغيير الساعة');
  return new Date(Math.min(...matches.map(date => date.getTime()))).toISOString();
}

export function formatGazaAppointment(value: string | Date): string {
  return `${new Intl.DateTimeFormat('ar', {
    dateStyle: 'full', timeStyle: 'short', timeZone: GAZA_ZONE, calendar: 'gregory',
  }).format(new Date(value))} بتوقيت غزة`;
}
