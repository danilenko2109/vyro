import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Upload } from 'lucide-react';
import { Button, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge, toast, toastError } from '@/components/ui';
import { CreativeThumb } from '@/components/CreativeThumb';
import { api } from '@/lib/api';
import { formatDate } from '@/lib/format';
import type { Creative } from '@/lib/types';

const ACCEPT = 'image/png,image/jpeg,image/gif,image/webp,video/mp4';

export default function CreativesPage() {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['creatives', 'mine'], queryFn: () => api<Creative[]>('/creatives', { query: { mine: true } }) });
  const upload = useMutation({
    mutationFn: async (files: File[]) => {
      for (const f of files) {
        const fd = new FormData();
        fd.append('file', f);
        fd.append('name', f.name.replace(/\.[^.]+$/, '').slice(0, 140));
        await api('/creatives', { method: 'POST', form: fd });
      }
    },
    onMutate: () => setBusy(true),
    onSettled: () => { setBusy(false); void qc.invalidateQueries({ queryKey: ['creatives'] }); },
    onSuccess: (_d, files) => toast.success(files.length > 1 ? `${files.length} creatives uploaded for review` : 'Creative uploaded for review'),
    onError: (e) => toastError(e),
  });
  return (
    <>
      <PageHeader title="Creatives" description="Banners and videos you use in campaigns. Each one is reviewed before it can run."
        actions={<>
          <input ref={input} type="file" accept={ACCEPT} multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; if (f.length) upload.mutate(f); }} />
          <Button icon={<Upload className="size-4" />} loading={busy} onClick={() => input.current?.click()}>Upload</Button>
        </>} />
      <p className="-mt-2 mb-4 text-xs text-fg-subtle">PNG, JPEG, GIF, WebP up to 5 MB; MP4 up to 50 MB.</p>
      {list.isLoading ? <Skeleton className="h-40" /> : list.error ? <ErrorState error={list.error} onRetry={() => list.refetch()} /> : !list.data?.length ? (
        <EmptyState title="No creatives yet" description="Upload banners or videos to attach them to campaigns." action={<Button onClick={() => input.current?.click()}>Upload creative</Button>} />
      ) : (
        <ul className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {list.data.map((c) => (
            <li key={c.id} className="rounded-lg border border-border bg-surface p-2">
              <CreativeThumb id={c.id} mimeType={c.mimeType} name={c.name} className="aspect-video w-full" />
              <p className="mt-2 truncate text-sm text-fg" title={c.name}>{c.name}</p>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-fg-subtle">
                <span>{c.width && c.height ? `${c.width}×${c.height}` : c.mimeType.split('/')[1]} · {formatDate(c.createdAt)}</span>
                <StatusBadge status={c.status} />
              </div>
              {c.status === 'REJECTED' && c.reviewReason && <p className="mt-1 text-xs text-danger">{c.reviewReason}</p>}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
