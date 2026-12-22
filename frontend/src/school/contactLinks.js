export function contactHref(kind, value) {
  const text = String(value ?? '').trim();
  if (kind === 'email' && /^[^\s@<>?,;#%]+@[^\s@<>?,;#%]+$/.test(text)) {
    return 'mailto:' + text.split('@').map(encodeURIComponent).join('@');
  }
  if (kind === 'phone') {
    const number = text.replace(/[٠-٩]/g, digit => String(digit.charCodeAt(0) - 0x660)).replace(/[\s().-]/g, '');
    if (/^\+?\d{3,20}$/.test(number)) return 'tel:' + number;
  }
  return undefined;
}
