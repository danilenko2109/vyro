import { cn } from '@/lib/cn';

export function Logo({ className, mark = false }: { className?: string; mark?: boolean }) {
  return (
    <span className={cn('inline-flex items-center gap-2 text-fg', className)}>
      <svg viewBox="0 0 32 32" className="size-6" aria-hidden>
        <rect width="32" height="32" rx="6" fill="currentColor" className="text-elevated" />
        <path d="M8 9h4.2l3.8 10.2L19.8 9H24l-6 14h-4z" fill="#8B7CFF" />
      </svg>
      {!mark && <span className="text-[15px] font-semibold tracking-[0.14em]">VYRA</span>}
    </span>
  );
}
