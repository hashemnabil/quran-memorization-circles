import { useEffect, useState } from 'react';
import { cachedImage } from '@/lib/offline-images';
import { useAuthStore } from '@/store/auth';
import { api } from '@/lib/api';
export function useCachedImage(src?: string | null, thumbnail = false) {
  const [cached, setCached] = useState<string>();
  const account = useAuthStore((state) => state.user?.id);
  useEffect(() => {
    let active = true; let objectUrl: string | undefined; setCached(undefined);
    let loading = false;
    const load = async () => {
      if (!src || !account || loading || !active) return;
      loading = true;
      try {
        const privateImage = /\/api(\/uploads\/(?:private-r2\/avatar-[a-zA-Z0-9_-]+-|group-r2\/[a-f0-9-]{36}\/)[a-f0-9]{32}\.(?:png|jpe?g|webp|gif))$/.exec(src);
        const blob = privateImage
          ? (await api.get(privateImage[1], { responseType: 'blob' })).data as Blob
          : await cachedImage(thumbnail && /\/api\/uploads\/public-r2\/(?:logos|courses)\/[\w.-]+$/.test(src)
            ? src + '?size=thumb' : src, account);
        if (blob && active) {
          const next = URL.createObjectURL(blob);
          setCached(next);
          if (objectUrl) URL.revokeObjectURL(objectUrl);
          objectUrl = next;
        }
      } catch { /* Keep the placeholder; retry when connectivity returns. */ }
      finally { loading = false; }
    };
    void load();
    window.addEventListener('online', load);
    return () => { active = false; window.removeEventListener('online', load); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [src, account, thumbnail]);
  const bundled = src?.startsWith('/brand-') || src?.startsWith('/assets/') || /^(data:|blob:)/.test(src || '');
  return bundled ? src : cached;
}
