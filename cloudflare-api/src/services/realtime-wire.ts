export const realtimeNamespace = '/realtime';

export function namespaceConnect(frame: string): string | null {
  const prefix = '40' + realtimeNamespace + ',';
  if (!frame.startsWith(prefix)) return null;
  try {
    const value = JSON.parse(frame.slice(prefix.length));
    return typeof value?.token === 'string' && value.token.length <= 4096 ? value.token : null;
  } catch { return null; }
}

export function readEvent(frame: string) {
  const match = /^42\/realtime,(\d{0,12})(\[.*\])$/s.exec(frame);
  if (!match) return null;
  try {
    const [name, value] = JSON.parse(match[2]);
    if (typeof name === 'string') return { name, value: value as unknown, ack: match[1] };
  } catch { /* Ignore malformed packets. */ }
  return null;
}

export const eventFrame = (event: string, payload: unknown) => '42' + realtimeNamespace + ',' + JSON.stringify([event, payload]);
export const ackFrame = (ack: string, ok: boolean) => '43' + realtimeNamespace + ',' + ack + JSON.stringify([{ ok }]);
