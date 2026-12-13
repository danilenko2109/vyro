import { useState, type ComponentType, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { Dialog as D } from 'radix-ui';
import { Menu, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui';
import { Logo } from './Logo';

export interface NavItem {
  to: string;
  label: string;
  icon: ComponentType<{ className?: string }>;
  badge?: number;
  end?: boolean;
}
export interface NavSection {
  title?: string;
  items: NavItem[];
}

function SidebarNav({ sections, onNavigate }: { sections: NavSection[]; onNavigate?: () => void }) {
  return (
    <nav aria-label="Main" className="flex flex-col gap-5 px-2">
      {sections.map((s, i) => (
        <div key={s.title ?? i}>
          {s.title && <p className="mb-1 px-2 text-2xs font-medium tracking-wider text-fg-subtle uppercase">{s.title}</p>}
          <ul className="flex flex-col gap-px">
            {s.items.map((it) => (
              <li key={it.to}>
                <NavLink
                  to={it.to}
                  end={it.end}
                  onClick={onNavigate}
                  className={({ isActive }) =>
                    cn(
                      'group flex h-8 items-center gap-2.5 rounded-md px-2 text-sm text-fg-muted transition-colors hover:bg-hover hover:text-fg',
                      isActive && 'bg-hover text-fg',
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <it.icon className={cn('size-4 shrink-0', isActive ? 'text-accent' : 'text-fg-subtle group-hover:text-fg-muted')} />
                      <span className="truncate">{it.label}</span>
                      {!!it.badge && <span className="tabular ml-auto rounded-sm bg-elevated px-1.5 text-2xs text-fg-muted">{it.badge}</span>}
                    </>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * Shell for authenticated areas (/app, /work, /admin): fixed sidebar on desktop,
 * drawer on mobile, sticky top bar. `areaLabel` tells staff which console they are in.
 */
export function AppShell({ sections, areaLabel, topbar, sidebarFooter, children }: {
  sections: NavSection[]; areaLabel?: string; topbar?: ReactNode; sidebarFooter?: ReactNode; children?: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const brand = (
    <div className="flex h-12 items-center gap-2 px-4">
      <Logo />
      {areaLabel && <span className="rounded-sm border border-border px-1.5 text-2xs text-fg-muted">{areaLabel}</span>}
    </div>
  );
  return (
    <div className="flex min-h-dvh">
      <aside className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col border-r border-border bg-bg lg:flex">
        {brand}
        <div className="flex-1 overflow-y-auto py-2 scrollbar-thin"><SidebarNav sections={sections} /></div>
        {sidebarFooter && <div className="border-t border-border p-2">{sidebarFooter}</div>}
      </aside>

      <D.Root open={open} onOpenChange={setOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-black/60 lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-bg lg:hidden" aria-describedby={undefined}>
            <D.Title className="sr-only">Navigation</D.Title>
            <div className="flex items-center justify-between pr-2">
              {brand}
              <D.Close asChild><Button variant="ghost" size="icon" aria-label="Close navigation"><X className="size-4" /></Button></D.Close>
            </div>
            <div className="flex-1 overflow-y-auto py-2"><SidebarNav sections={sections} onNavigate={() => setOpen(false)} /></div>
            {sidebarFooter && <div className="border-t border-border p-2">{sidebarFooter}</div>}
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-2 border-b border-border bg-bg/90 px-3 backdrop-blur sm:px-5">
          <Button variant="ghost" size="icon" className="lg:hidden" aria-label="Open navigation" onClick={() => setOpen(true)}>
            <Menu className="size-4" />
          </Button>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2">{topbar}</div>
        </header>
        <main key={location.pathname} className="mx-auto w-full max-w-[1440px] min-w-0 flex-1 px-3 py-5 sm:px-5 lg:px-6">
          {children ?? <Outlet />}
        </main>
      </div>
    </div>
  );
}
