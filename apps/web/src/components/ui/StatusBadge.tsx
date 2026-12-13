import { cn } from '@/lib/cn';

export type Tone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger' | 'info';

const tones: Record<Tone, string> = {
  neutral: 'text-fg-muted bg-fg-muted/10',
  accent: 'text-accent bg-accent/12',
  success: 'text-success bg-success/12',
  warning: 'text-warning bg-warning/12',
  danger: 'text-danger bg-danger/12',
  info: 'text-info bg-info/12',
};

/** Maps every domain status used in VYRA to a tone and a human label. */
const STATUS_MAP: Record<string, [Tone, string]> = {
  // campaigns
  DRAFT: ['neutral', 'Draft'],
  PENDING_REVIEW: ['warning', 'Pending review'],
  APPROVED: ['success', 'Approved'],
  REJECTED: ['danger', 'Rejected'],
  SCHEDULED: ['info', 'Scheduled'],
  ACTIVE: ['success', 'Active'],
  PAUSED: ['neutral', 'Paused'],
  COMPLETED: ['neutral', 'Completed'],
  CANCELLED: ['neutral', 'Cancelled'],
  SUSPENDED: ['danger', 'Suspended'],
  // conversions
  PENDING: ['warning', 'Pending'],
  REVERSED: ['danger', 'Reversed'],
  PAID: ['success', 'Paid'],
  // deposits / withdrawals
  CREATED: ['neutral', 'Created'],
  AWAITING_PAYMENT: ['warning', 'Awaiting payment'],
  PROCESSING: ['info', 'Processing'],
  FAILED: ['danger', 'Failed'],
  REFUNDED: ['neutral', 'Refunded'],
  REQUESTED: ['warning', 'Requested'],
  UNDER_REVIEW: ['warning', 'Under review'],
  // tickets
  OPEN: ['accent', 'Open'],
  IN_PROGRESS: ['info', 'In progress'],
  WAITING_FOR_USER: ['warning', 'Waiting for user'],
  WAITING_FOR_INTERNAL: ['warning', 'Waiting for team'],
  RESOLVED: ['success', 'Resolved'],
  CLOSED: ['neutral', 'Closed'],
  // integrations
  NOT_CONFIGURED: ['neutral', 'Not configured'],
  CONNECTED: ['success', 'Connected'],
  DEGRADED: ['warning', 'Degraded'],
  DISABLED: ['neutral', 'Disabled'],
  ARCHIVED: ['neutral', 'Archived'],
};

export function Badge({ tone = 'neutral', children, className, dot }: { tone?: Tone; children: React.ReactNode; className?: string; dot?: boolean }) {
  return (
    <span className={cn('inline-flex h-5 items-center gap-1.5 rounded-sm px-1.5 text-2xs font-medium whitespace-nowrap', tones[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

export function StatusBadge({ status, className }: { status: string; className?: string }) {
  const [tone, label] = STATUS_MAP[status] ?? ['neutral', status.replaceAll('_', ' ').toLowerCase()];
  return <Badge tone={tone} dot className={className}>{label}</Badge>;
}
