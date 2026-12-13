import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router';
import { Menu, X } from 'lucide-react';
import { Logo } from '@/components/layout/Logo';
import { Button } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { cn } from '@/lib/cn';

const NAV = [
  { to: '/features', label: 'Features' },
  { to: '/how-it-works', label: 'How it works' },
  { to: '/networks', label: 'Networks' },
];

export default function PublicLayout() {
  const status = useAuth((s) => s.status);
  const [open, setOpen] = useState(false);
  const { pathname, hash } = useLocation();
  useEffect(() => { setOpen(false); if (!hash) window.scrollTo(0, 0); }, [pathname, hash]);
  const actions = status === 'authenticated'
    ? <Button asChild variant="primary"><Link to="/app">Open app</Link></Button>
    : <><Button asChild variant="ghost"><Link to="/login">Sign in</Link></Button><Button asChild variant="primary"><Link to="/register">Get started</Link></Button></>;
  return (
    <div className="flex min-h-dvh flex-col bg-bg text-fg">
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-elevated focus:px-3 focus:py-2">Skip to content</a>
      <header className="sticky top-0 z-40 border-b border-border bg-bg/95 backdrop-blur supports-[backdrop-filter]:bg-bg/80">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-8 px-5">
          <Link to="/" aria-label="VYRA home"><Logo /></Link>
          <nav aria-label="Main" className="hidden items-center gap-6 text-sm md:flex">
            {NAV.map((n) => <NavLink key={n.to} to={n.to} className={({ isActive }) => cn('transition-colors hover:text-fg', isActive ? 'text-fg' : 'text-fg-muted')}>{n.label}</NavLink>)}
          </nav>
          <div className="ml-auto hidden items-center gap-2 md:flex">{actions}</div>
          <Button variant="ghost" size="icon" className="ml-auto md:hidden" aria-label={open ? 'Close menu' : 'Open menu'} aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? <X className="size-5" /> : <Menu className="size-5" />}
          </Button>
        </div>
        {open && (
          <nav aria-label="Main" className="border-t border-border px-5 pb-5 pt-2 md:hidden">
            <ul className="flex flex-col">{NAV.map((n) => <li key={n.to}><NavLink to={n.to} className="block py-3 text-base text-fg">{n.label}</NavLink></li>)}</ul>
            <div className="mt-3 flex gap-2">{actions}</div>
          </nav>
        )}
      </header>
      <main id="main" className="flex-1"><Outlet /></main>
      <Footer />
    </div>
  );
}

function Footer() {
  const cols: Array<[string, Array<[string, string]>]> = [
    ['Product', [['Features', '/features'], ['How it works', '/how-it-works'], ['Networks and integrations', '/networks']]],
    ['Account', [['Create account', '/register'], ['Sign in', '/login'], ['Reset password', '/forgot-password']]],
    ['Legal', [['Terms of service', '/legal/terms'], ['Privacy policy', '/legal/privacy'], ['Cookie policy', '/legal/cookies']]],
  ];
  return (
    <footer className="border-t border-border">
      <div className="mx-auto grid max-w-6xl gap-10 px-5 py-12 sm:grid-cols-2 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div>
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-fg-muted">Operations platform for performance marketing and traffic arbitrage teams.</p>
        </div>
        {cols.map(([title, links]) => (
          <div key={title}>
            <h2 className="text-xs font-medium uppercase tracking-wider text-fg-subtle">{title}</h2>
            <ul className="mt-3 flex flex-col gap-2 text-sm">{links.map(([l, to]) => <li key={to}><Link to={to} className="text-fg-muted hover:text-fg">{l}</Link></li>)}</ul>
          </div>
        ))}
      </div>
      <div className="border-t border-border">
        <p className="mx-auto max-w-6xl px-5 py-5 text-xs text-fg-subtle">© {new Date().getFullYear()} VYRA. All rights reserved.</p>
      </div>
    </footer>
  );
}

/** Shared section scaffolding for marketing pages. */
export function Section({ id, eyebrow, title, intro, children, className }: { id?: string; eyebrow?: string; title: string; intro?: React.ReactNode; children?: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={cn('border-t border-border', className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="mx-auto max-w-6xl px-5 py-20 sm:py-24">
        <div className="max-w-2xl">
          {eyebrow && <p className="text-sm font-medium text-accent">{eyebrow}</p>}
          <h2 id={id ? `${id}-title` : undefined} className="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h2>
          {intro && <p className="mt-4 text-lg text-fg-muted text-pretty">{intro}</p>}
        </div>
        {children && <div className="mt-12">{children}</div>}
      </div>
    </section>
  );
}

export function PageHero({ title, intro }: { title: string; intro: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-6xl px-5 pb-16 pt-20 sm:pt-28">
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tight text-balance sm:text-5xl">{title}</h1>
      <p className="mt-5 max-w-2xl text-lg text-fg-muted text-pretty">{intro}</p>
    </div>
  );
}

export function FinalCta() {
  const status = useAuth((s) => s.status);
  return (
    <section className="border-t border-border">
      <div className="mx-auto flex max-w-6xl flex-col items-start gap-6 px-5 py-20 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-3xl font-semibold tracking-tight">Run your traffic operations in one place.</h2>
          <p className="mt-3 max-w-xl text-fg-muted">Create an account, browse the offers available to you and set up your first campaign. Your manager reviews it before it goes live.</p>
        </div>
        <Button asChild variant="primary" size="lg"><Link to={status === 'authenticated' ? '/app' : '/register'}>{status === 'authenticated' ? 'Open app' : 'Get started'}</Link></Button>
      </div>
    </section>
  );
}
