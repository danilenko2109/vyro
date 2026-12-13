import { useEffect, useState } from 'react';
import { Film, ImageOff } from 'lucide-react';
import { apiBlobUrl } from '@/lib/api';
import { cn } from '@/lib/cn';

/** Loads a creative preview through the authenticated API (files are never public). */
export function CreativeThumb({ id, mimeType, name, className }: { id: string; mimeType: string; name: string; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const isVideo = mimeType.startsWith('video/');
  useEffect(() => {
    if (isVideo) return;
    let url: string | null = null;
    let alive = true;
    apiBlobUrl(`/creatives/${id}/preview`).then((u) => { url = u; if (alive) setSrc(u); }).catch(() => alive && setFailed(true));
    return () => { alive = false; if (url) URL.revokeObjectURL(url); };
  }, [id, isVideo]);
  return (
    <div className={cn('grid place-items-center overflow-hidden rounded-md border border-border bg-elevated', className)}>
      {isVideo ? <Film className="size-5 text-fg-subtle" aria-label={`${name} (video)`} /> : failed ? <ImageOff className="size-5 text-fg-subtle" aria-label="Preview unavailable" /> : src ? <img src={src} alt={name} className="h-full w-full object-contain" /> : <span className="sr-only">Loading preview</span>}
    </div>
  );
}
