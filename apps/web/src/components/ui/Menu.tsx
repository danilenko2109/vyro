import type { ReactNode } from 'react';
import { DropdownMenu as M, Tabs as T, Tooltip as TT } from 'radix-ui';
import { MoreHorizontal } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './Button';

export interface MenuAction {
  label: string;
  onSelect: () => void;
  icon?: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

/** Contextual row/resource action menu. Only pass actions the actor is allowed to perform. */
export function ActionMenu({ actions, label = 'Actions', trigger }: { actions: MenuAction[]; label?: string; trigger?: ReactNode }) {
  if (!actions.length) return null;
  return (
    <M.Root>
      <M.Trigger asChild>
        {trigger ?? <Button variant="ghost" size="icon" aria-label={label}><MoreHorizontal className="size-4" /></Button>}
      </M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={4} className="z-50 min-w-44 rounded-md bg-elevated p-1 shadow-overlay">
          {actions.map((a) => (
            <div key={a.label}>
              {a.separatorBefore && <M.Separator className="my-1 h-px bg-border" />}
              <M.Item
                disabled={a.disabled}
                onSelect={a.onSelect}
                className={cn(
                  'flex h-8 cursor-default items-center gap-2 rounded-sm px-2 text-sm outline-none select-none',
                  'data-[highlighted]:bg-hover data-[disabled]:opacity-40',
                  a.danger ? 'text-danger' : 'text-fg',
                )}
              >
                {a.icon}
                {a.label}
              </M.Item>
            </div>
          ))}
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

export function Tabs({ tabs, value, onValueChange, children }: { tabs: Array<{ value: string; label: string; count?: number }>; value: string; onValueChange: (v: string) => void; children?: ReactNode }) {
  return (
    <T.Root value={value} onValueChange={onValueChange}>
      <T.List className="flex gap-1 overflow-x-auto border-b border-border scrollbar-thin" aria-label="Sections">
        {tabs.map((t) => (
          <T.Trigger
            key={t.value}
            value={t.value}
            className="relative -mb-px flex h-9 shrink-0 items-center gap-1.5 border-b-2 border-transparent px-2.5 text-sm text-fg-muted transition-colors hover:text-fg data-[state=active]:border-accent data-[state=active]:text-fg"
          >
            {t.label}
            {t.count !== undefined && <span className="tabular rounded-sm bg-elevated px-1 text-2xs text-fg-muted">{t.count}</span>}
          </T.Trigger>
        ))}
      </T.List>
      {children}
    </T.Root>
  );
}
export const TabPanel = ({ value, children }: { value: string; children: ReactNode }) => (
  <T.Content value={value} className="pt-4 focus:outline-none">{children}</T.Content>
);

export function Tooltip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <TT.Provider delayDuration={300}>
      <TT.Root>
        <TT.Trigger asChild>{children}</TT.Trigger>
        <TT.Portal>
          <TT.Content sideOffset={6} className="z-50 max-w-xs rounded-sm bg-elevated px-2 py-1 text-xs text-fg shadow-overlay">{content}</TT.Content>
        </TT.Portal>
      </TT.Root>
    </TT.Provider>
  );
}
