import { useState, type ReactNode } from 'react';
import { Dialog as D, AlertDialog as AD } from 'radix-ui';
import { X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';
import { Field, Textarea } from './Field';

const overlay = 'fixed inset-0 z-50 bg-black/60 data-[state=open]:animate-in';
const content =
  'fixed top-1/2 left-1/2 z-50 w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 rounded-lg bg-elevated shadow-overlay ' +
  'max-h-[calc(100dvh-2rem)] overflow-y-auto scrollbar-thin focus:outline-none';

export function Dialog({ open, onOpenChange, title, description, children, footer, size = 'md', trigger }: {
  open?: boolean; onOpenChange?: (v: boolean) => void; title: string; description?: ReactNode; children?: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg'; trigger?: ReactNode;
}) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <D.Trigger asChild>{trigger}</D.Trigger>}
      <D.Portal>
        <D.Overlay className={overlay} />
        <D.Content className={cn(content, { sm: 'max-w-sm', md: 'max-w-lg', lg: 'max-w-3xl' }[size])}>
          <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
            <div>
              <D.Title className="text-sm font-semibold text-fg">{title}</D.Title>
              {description ? <D.Description className="mt-1 text-sm text-fg-muted">{description}</D.Description> : <D.Description className="sr-only">{title}</D.Description>}
            </div>
            <D.Close asChild>
              <Button variant="ghost" size="icon" aria-label="Close"><X className="size-4" /></Button>
            </D.Close>
          </div>
          {children && <div className="px-5 py-4">{children}</div>}
          {footer && <div className="flex justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}

/**
 * Confirmation for consequential actions. When `reasonRequired` is set the confirm button stays
 * disabled until a reason is entered; the reason is passed to `onConfirm` (the backend validates it too).
 */
export function ConfirmDialog({ open, onOpenChange, title, description, confirmLabel = 'Confirm', tone = 'primary', reasonRequired, reasonLabel = 'Reason', onConfirm, loading }: {
  open: boolean; onOpenChange: (v: boolean) => void; title: string; description?: ReactNode; confirmLabel?: string; tone?: 'primary' | 'danger';
  reasonRequired?: boolean; reasonLabel?: string; onConfirm: (reason?: string) => void | Promise<void>; loading?: boolean;
}) {
  const [reason, setReason] = useState('');
  const blocked = reasonRequired && reason.trim().length < 3;
  return (
    <AD.Root open={open} onOpenChange={(v) => { if (!v) setReason(''); onOpenChange(v); }}>
      <AD.Portal>
        <AD.Overlay className={overlay} />
        <AD.Content className={cn(content, 'max-w-md')}>
          <div className="px-5 pt-5">
            <AD.Title className="text-sm font-semibold text-fg">{title}</AD.Title>
            {description ? <AD.Description className="mt-1.5 text-sm text-fg-muted">{description}</AD.Description> : <AD.Description className="sr-only">{title}</AD.Description>}
          </div>
          {reasonRequired && (
            <div className="px-5 pt-4">
              <Field label={reasonLabel} required hint="Stored in the activity log and visible to the team.">
                <Textarea value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1000} />
              </Field>
            </div>
          )}
          <div className="mt-5 flex justify-end gap-2 border-t border-border px-5 py-3">
            <AD.Cancel asChild><Button disabled={loading}>Cancel</Button></AD.Cancel>
            <Button
              variant={tone === 'danger' ? 'danger' : 'primary'}
              disabled={blocked}
              loading={loading}
              onClick={async () => { await onConfirm(reasonRequired ? reason.trim() : undefined); }}
            >
              {confirmLabel}
            </Button>
          </div>
        </AD.Content>
      </AD.Portal>
    </AD.Root>
  );
}
