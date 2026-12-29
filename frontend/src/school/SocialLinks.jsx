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

export function SocialLinks({ links }) {
  if (!Array.isArray(links) || !links.length) return null;
  return <nav className="school-social-links" aria-label="المدرسة على منصات التواصل">
    {links.map((link, index) => {
      const platform = socialPlatforms[link?.platform];
      if (typeof platform !== 'string' || typeof link.url !== 'string') return null;
      // Do not show generic placeholder arrows in the public footer.
      // Custom/other links remain editable in the admin panel but stay hidden
      // until a supported social platform is selected.
      if (link.platform === 'other') return null;
      const url = parseSocialUrl(link.url);
      if (!url) return null;
      const label = link.label?.trim() || platform;
      return <a key={index} href={url.href} title={label} aria-label={label} target="_blank" rel="noopener noreferrer">
        {link.platform === 'other' ? <span aria-hidden="true">↗</span> : <img src={'/school-social/' + link.platform + '.svg'} alt="" width="20" height="20" />}
      </a>;
    })}
  </nav>;
}
