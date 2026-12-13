import { Toaster as Sonner, toast } from 'sonner';

export function Toaster() {
  return (
    <Sonner
      theme="dark"
      position="bottom-right"
      toastOptions={{
        classNames: {
          toast: '!bg-elevated !border !border-border !text-fg !rounded-md !text-sm !shadow-overlay',
          description: '!text-fg-muted',
          success: '[&_[data-icon]]:!text-success',
          error: '[&_[data-icon]]:!text-danger',
          warning: '[&_[data-icon]]:!text-warning',
        },
      }}
    />
  );
}

/** Surfaces API failures with the request id so support can trace them. Never swallow errors silently. */
export function toastError(err: unknown, fallback = 'The request failed') {
  const e = err as { message?: string; requestId?: string };
  toast.error(e?.message ?? fallback, { description: e?.requestId ? `Request ID ${e.requestId}` : undefined });
}

export { toast };
