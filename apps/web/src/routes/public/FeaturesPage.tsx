import { Check } from 'lucide-react';
import { Badge } from '@/components/ui';
import { FEATURES } from './content';
import { FinalCta, PageHero } from './PublicLayout';

export default function FeaturesPage() {
  return (
    <>
      <PageHero title="Features" intro="What VYRA does today, by area. Items still being built are marked." />
      {FEATURES.map((f) => (
        <section key={f.id} id={f.id} aria-labelledby={`${f.id}-title`} className="scroll-mt-20 border-t border-border">
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 px-5 py-16 md:grid-cols-[1fr_1.2fr]">
            <div>
              <f.icon className="size-5 text-fg-muted" aria-hidden />
              <h2 id={`${f.id}-title`} className="mt-3 flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">{f.title}{f.status === 'in-development' && <Badge tone="warning">In development</Badge>}</h2>
              <p className="mt-3 text-fg-muted">{f.summary}</p>
            </div>
            <ul className="flex flex-col gap-3">
              {f.points.map((p) => <li key={p} className="flex gap-3"><Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden /><span>{p}</span></li>)}
            </ul>
          </div>
        </section>
      ))}
      <FinalCta />
    </>
  );
}
