import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { DEFAULT_SCHOOL_LOGO, SCHOOL_DISPLAY_LOGO } from '@/config/branding';

export function useSchoolIdentity() {
  const settings = useQuery({
    queryKey: ['settings', 'public'],
    queryFn: async ({ signal }) => (await api.get<{ logoUrl?: string }>('/settings/public', { signal })).data,
    staleTime: 600000,
  });
  const cms = useQuery({
    queryKey: ['school-cms', 'published'],
    queryFn: async ({ signal }) => (await api.get<{ logoMediaId?: string }>('/school-cms/published', { signal })).data,
    retry: false,
  });
  const configuredLogo = settings.data?.logoUrl;
  const fallback = configuredLogo && configuredLogo !== DEFAULT_SCHOOL_LOGO ? configuredLogo : SCHOOL_DISPLAY_LOGO;
  const id = cms.data?.logoMediaId;
  const logo = id && /^[a-f0-9-]{36}$/i.test(id)
    ? new URL(api.defaults.baseURL || '/api', window.location.origin).href.replace(/\/$/, '') + '/school-media/files/' + id + '?size=thumb'
    : fallback;
  useEffect(() => {
    const link = document.querySelector<HTMLLinkElement>('link[rel="icon"]');
    if (!link || logo === SCHOOL_DISPLAY_LOGO) return;
    let active = true;
    const original = link.getAttribute('href');
    const type = link.getAttribute('type');
    const image = new Image();
    image.onload = () => {
      if (!active) return;
      link.removeAttribute('type');
      link.href = logo;
    };
    image.src = logo;
    return () => {
      active = false;
      if (original) link.setAttribute('href', original);
      if (type) link.setAttribute('type', type);
    };
  }, [logo]);
  return { logo, fallback };
}
