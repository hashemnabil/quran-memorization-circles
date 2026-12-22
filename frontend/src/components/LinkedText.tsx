import { Link } from 'react-router-dom';
import { nativeRouteFromUrl, schoolMessageLink } from '@/lib/app-links';

const URL_PATTERN = /(?:https?:\/\/|www\.)[^\s<>"']+/giu;

export default function LinkedText({ text }: { text: string }) {
  const parts: (string | { label: string; href: string })[] = [];
  let offset = 0;
  for (const match of text.matchAll(URL_PATTERN)) {
    const start = match.index ?? 0;
    if (start > offset) parts.push(text.slice(offset, start));
    const label = match[0].replace(/[.,!?؛،:)}\]]+$/u, '');
    if (label) {
      const original = label.startsWith('www.') ? `https://${label}` : label;
      const href = schoolMessageLink(original);
      parts.push({ label: href === original ? label : href, href });
    }
    offset = start + match[0].length;
    if (label.length < match[0].length) parts.push(match[0].slice(label.length));
  }
  if (offset < text.length) parts.push(text.slice(offset));
  const className = 'content-link break-all underline underline-offset-2';
  return <>{parts.map((part, index) => {
    if (typeof part === 'string') return part;
    const route = nativeRouteFromUrl(part.href);
    return route ? <Link key={index} to={route} className={className}>{part.label}</Link>
      : <a key={index} href={part.href} target="_blank" rel="noopener noreferrer" className={className}>{part.label}</a>;
  })}</>;
}
