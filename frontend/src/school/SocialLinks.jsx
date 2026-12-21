export const socialPlatforms = {
  whatsapp: 'واتساب', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك',
  x: 'إكس', youtube: 'يوتيوب', telegram: 'تيليغرام', other: 'منصة أخرى',
};

export function SocialLinks({ links }) {
  if (!Array.isArray(links) || !links.length) return null;
  return <nav className="school-social-links" aria-label="المدرسة على منصات التواصل">
    {links.map((link, index) => {
      const platform = socialPlatforms[link?.platform];
      if (typeof platform !== 'string' || typeof link.url !== 'string') return null;
      let url;
      try { url = new URL(link.url); } catch { return null; }
      if (url.protocol !== 'https:' || url.username || url.password) return null;
      const label = link.label?.trim() || platform;
      return <a key={index} href={url.href} title={label} aria-label={label} target="_blank" rel="noopener noreferrer">
        {link.platform === 'other' ? <span aria-hidden="true">↗</span> : <img src={'/school-social/' + link.platform + '.svg'} alt="" width="20" height="20" />}
      </a>;
    })}
  </nav>;
}
