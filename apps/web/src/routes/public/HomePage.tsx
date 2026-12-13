import { Link } from 'react-router';
import { ArrowRight } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { useAuth } from '@/lib/auth';
import { FEATURES, SECURITY, STEPS } from './content';
import { FinalCta, Section } from './PublicLayout';

const LIFECYCLE = ['Offer discovery', 'Campaign creation', 'Approval', 'Budget reservation', 'Traffic tracking', 'Conversion attribution', 'Revenue calculation', 'Settlement', 'Reporting'];

const FAQ: Array<[string, React.ReactNode]> = [
  ['Who is VYRA for?', 'Media buyers and arbitrage teams who run paid traffic to affiliate offers, and the managers, finance and support staff who work with them.'],
  ['How are conversions tracked?', 'Each campaign gets tracking links that pass a click id to the advertiser. The advertiser or network reports conversions back to VYRA by server-to-server postback, which can be signed and restricted to known IP addresses. Conversions are matched to the click within the attribution window.'],
  ['Is every postback paid?', 'No. Duplicates are detected, unknown clicks are not paid, and conversions with risk signals are held for manual review. Pending conversions only become earnings once approved.'],
  ['How do deposits and withdrawals work?', 'Deposits are made by bank transfer to the details shown in your account and are credited once two finance staff confirm receipt. Withdrawals come from your available balance, need you to confirm your identity, and are reviewed by finance; larger amounts need a second approver.'],
  ['Can I see how my numbers are calculated?', 'Yes. Your balance is the sum of ledger entries you can browse in Finance, and every conversion shows its attribution and status history.'],
  ['Which traffic sources can I use?', 'The traffic sources configured by your organization, within each offer’s restrictions. Restrictions are shown on the offer and checked again when you submit a campaign.'],
  ['Does VYRA hide traffic sources or adjust attribution?', 'No. Referrers and sources are passed through unchanged, attribution follows recorded clicks, and traffic-quality signals are flagged for review rather than concealed.'],
];

export default function HomePage() {
  const status = useAuth((s) => s.status);
  return (
    <>
      <section aria-labelledby="hero-title">
        <div className="mx-auto max-w-6xl px-5 pb-20 pt-20 sm:pb-28 sm:pt-32">
          <h1 id="hero-title" className="max-w-4xl text-5xl font-semibold tracking-tight text-balance sm:text-display">Take Control of Your Traffic.</h1>
          <p className="mt-6 max-w-2xl text-lg text-fg-muted text-pretty sm:text-xl">One powerful platform to manage campaigns, discover offers, track conversions and control your performance marketing operations.</p>
          <div className="mt-10 flex flex-wrap gap-3">
            <Button asChild variant="primary" size="lg"><Link to={status === 'authenticated' ? '/app' : '/register'}>{status === 'authenticated' ? 'Open app' : 'Get Started'}</Link></Button>
            <Button asChild variant="secondary" size="lg"><Link to="/features">Explore the Platform</Link></Button>
          </div>
        </div>
      </section>

      <Section id="overview" eyebrow="Product overview" title="One system from offer to settlement."
        intro="Campaigns, tracking, conversions and money share one backend and one data model, so a conversion, the earning it creates and the report that shows it always agree.">
        <ol className="grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-3">
          {LIFECYCLE.map((s, i) => (
            <li key={s} className="flex items-baseline gap-3 bg-bg px-5 py-4">
              <span className="font-mono text-xs tabular-nums text-fg-subtle">{String(i + 1).padStart(2, '0')}</span>
              <span className="text-sm">{s}</span>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="capabilities" eyebrow="Key capabilities" title="Built for the daily work of buying traffic.">
        <div className="grid grid-cols-1 gap-x-10 gap-y-12 md:grid-cols-2">
          {FEATURES.map((f) => (
            <article key={f.id} className="flex gap-4">
              <f.icon className="mt-1 size-5 shrink-0 text-fg-muted" aria-hidden />
              <div>
                <h3 className="flex flex-wrap items-center gap-2 text-lg font-medium">{f.title}{f.status === 'in-development' && <Badge tone="warning">In development</Badge>}</h3>
                <p className="mt-1.5 text-fg-muted">{f.summary}</p>
                <Link to={`/features#${f.id}`} className="mt-2 inline-flex items-center gap-1 text-sm text-accent hover:underline">Details<ArrowRight className="size-3.5" aria-hidden /></Link>
              </div>
            </article>
          ))}
        </div>
      </Section>

      <Section id="how" eyebrow="How it works" title="From sign-up to settlement in nine steps.">
        <ol className="grid grid-cols-1 gap-x-10 gap-y-8 md:grid-cols-3">
          {STEPS.map(([title, text], i) => (
            <li key={title}>
              <span className="font-mono text-xs tabular-nums text-fg-subtle">Step {i + 1}</span>
              <h3 className="mt-1 font-medium">{title}</h3>
              <p className="mt-1.5 text-sm text-fg-muted">{text}</p>
            </li>
          ))}
        </ol>
        <Link to="/how-it-works" className="mt-10 inline-flex items-center gap-1 text-sm text-accent hover:underline">Read the full walkthrough<ArrowRight className="size-3.5" aria-hidden /></Link>
      </Section>

      <Section id="security" eyebrow="Security and reliability" title="Money and permissions are enforced on the server.">
        <ul className="grid grid-cols-1 gap-x-10 gap-y-10 sm:grid-cols-2">
          {SECURITY.map(([Icon, t, d]) => (
            <li key={t} className="flex gap-4">
              <Icon className="mt-0.5 size-5 shrink-0 text-success" aria-hidden />
              <div><h3 className="font-medium">{t}</h3><p className="mt-1.5 text-fg-muted">{d}</p></div>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="faq" eyebrow="FAQ" title="Questions buyers ask first.">
        <div className="max-w-3xl divide-y divide-border border-y border-border">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium [&::-webkit-details-marker]:hidden">
                {q}<span aria-hidden className="text-fg-subtle transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-fg-muted">{a}</p>
            </details>
          ))}
        </div>
      </Section>

      <FinalCta />
    </>
  );
}
