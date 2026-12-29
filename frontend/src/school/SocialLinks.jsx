export const socialPlatforms = {
  whatsapp: 'واتساب', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك',
  x: 'إكس', youtube: 'يوتيوب', telegram: 'تيليغرام', other: 'منصة أخرى',
};

export function normalizeSocialUrl(value) {
  return value.replace(/[\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '').trim();
}

export function parseSocialUrl(value) {
  try {
    const text = normalizeSocialUrl(value);
    if (!/^https:\/\//i.test(text) || /\s/.test(text)) return null;
    const url = new URL(text);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch { return null; }
}

function inferPlatformFromUrl(url) {
  const host = url.hostname.replace(/^www\./i, '').toLowerCase();
  if (host.includes('whatsapp') || host === 'wa.me') return 'whatsapp';
  if (host.includes('facebook') || host === 'fb.me') return 'facebook';
  if (host.includes('instagram')) return 'instagram';
  if (host.includes('tiktok')) return 'tiktok';
  if (host.includes('youtube') || host === 'youtu.be') return 'youtube';
  if (host.includes('telegram') || host === 't.me') return 'telegram';
  if (host === 'x.com' || host.includes('twitter')) return 'x';
  return null;
}

export function SocialLinks({ links }) {
  if (!Array.isArray(links) || !links.length) return null;
  return <nav className="school-social-links" aria-label="المدرسة على منصات التواصل">
    {links.map((link, index) => {
      if (typeof link.url !== 'string') return null;
      const url = parseSocialUrl(link.url);
      if (!url) return null;
      const resolvedPlatform = link.platform === 'other' ? inferPlatformFromUrl(url) : link.platform;
      const platform = socialPlatforms[resolvedPlatform];
      if (typeof platform !== 'string') return null;
      const label = link.label?.trim() || platform;
      return <a key={index} href={url.href} title={label} aria-label={label} target="_blank" rel="noopener noreferrer">
        <img src={'/school-social/' + resolvedPlatform + '.svg'} alt="" width="20" height="20" />
      </a>;
    })}
  </nav>;
}
