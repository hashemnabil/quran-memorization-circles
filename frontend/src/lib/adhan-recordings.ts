export const adhanRecordings = {
  'nasser-alqatami': 'ناصر القطامي',
  'islam-sobhi': 'إسلام صبحي',
  'omar-hisham': 'عمر هشام العربي',
} as const;

export type AdhanRecording = keyof typeof adhanRecordings;
export type AdhanSource = AdhanRecording | 'custom';
export const defaultAdhanRecording: AdhanRecording = 'nasser-alqatami';

export function resolveAdhanSource(value: unknown): AdhanSource {
  if (value === 'custom') return value;
  if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(adhanRecordings, value)) return value as AdhanRecording;
  return defaultAdhanRecording;
}

export function adhanRecordingUrl(recording: AdhanRecording): string {
  return `/sounds/adhan-${recording}.ogg`;
}
