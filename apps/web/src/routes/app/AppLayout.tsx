import { useEffect } from 'react';
import { Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { DropdownMenu as M } from 'radix-ui';
import { BarChart3, Banknote, Gauge, Image, LayoutGrid, LogOut, Megaphone, Settings, Target, Briefcase, LifeBuoy } from 'lucide-react';
import { AppShell, type NavSection } from '@/components/layout/AppShell';
import { Button, InlineAlert, Skeleton, toast, toastError } from '@/components/ui';
import { api } from '@/lib/api';
import { isStaff, useAuth } from '@/lib/auth';
import { NotificationBell } from '@/components/NotificationBell';

const sections: NavSection[] = [
  { items: [{ to: '/app', label: 'Dashboard', icon: Gauge, end: true }] },
  { title: 'Marketing', items: [
    { to: '/app/offers', label: 'Offers', icon: LayoutGrid },
    { to: '/app/campaigns', label: 'Campaigns', icon: Megaphone },
    { to: '/app/creatives', label: 'Creatives', icon: Image },
  ] },
  { title: 'Performance', items: [
    { to: '/app/reports', label: 'Reports', icon: BarChart3 },
    { to: '/app/conversions', label: 'Conversions', icon: Target },
  ] },
  { title: 'Money', items: [{ to: '/app/finance', label: 'Finance', icon: Banknote }] },
  { title: 'Account', items: [{ to: '/app/support', label: 'Support', icon: LifeBuoy }, { to: '/app/settings', label: 'Settings', icon: Settings }] },
];

/** Redirects to sign-in when there is no session; shows a skeleton while the session is restored. */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <div className="p-6"><Skeleton className="h-8 w-48" /></div>;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

function UserMenu() {
  const { me, signOut } = useAuth();
  const nav = useNavigate();
  if (!me) return null;
  const org = me.memberships.find((m) => m.membershipId === me.activeMembershipId)?.organization;
  return (
    <M.Root>
      <M.Trigger asChild>
        <Button variant="ghost" size="sm" aria-label="Account menu">
          <span className="grid size-6 place-items-center rounded-full bg-elevated text-2xs font-semibold text-fg">{me.displayName.slice(0, 1).toUpperCase()}</span>
          <span className="hidden max-w-40 truncate sm:inline">{me.displayName}</span>
        </Button>
      </M.Trigger>
      <M.Portal>
        <M.Content align="end" sideOffset={6} className="z-50 min-w-56 rounded-md border border-border bg-elevated p-1 text-sm shadow-lg">
          <div className="px-2 py-1.5">
            <p className="truncate text-fg">{me.email}</p>
            {org && <p className="truncate text-xs text-fg-muted">{org.name}</p>}
          </div>
          <M.Separator className="my-1 h-px bg-border" />
          {isStaff(me) && <M.Item onSelect={() => nav('/work')} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-hover"><Briefcase className="size-4" />Work Panel</M.Item>}
          <M.Item onSelect={() => nav('/app/settings')} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-hover"><Settings className="size-4" />Settings</M.Item>
          <M.Item onSelect={async () => { await signOut(); nav('/login'); }} className="flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 outline-none data-[highlighted]:bg-hover"><LogOut className="size-4" />Sign out</M.Item>
        </M.Content>
      </M.Portal>
    </M.Root>
  );
}

function VerifyBanner() {
  const me = useAuth((s) => s.me);
  if (!me || me.emailVerified) return null;
  return (
    <div className="mb-4">
      <InlineAlert tone="warning" title="Confirm your email">
        Some actions stay locked until you open the link we emailed to {me.email}.{' '}
        <button className="text-accent underline" onClick={() => api('/auth/verify-email/resend', { method: 'POST' }).then(() => toast.success('Confirmation email sent')).catch(toastError)}>Send again</button>
      </InlineAlert>
    </div>
  );
}

export default function AppLayout() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo(0, 0); }, [pathname]);
  return (
    <RequireAuth>
      <AppShell sections={sections} topbar={<><NotificationBell /><UserMenu /></>}>
        <VerifyBanner />
        <Outlet />
      </AppShell>
    </RequireAuth>
  );
}
