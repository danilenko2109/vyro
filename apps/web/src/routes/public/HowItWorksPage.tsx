import { STEPS } from './content';
import { FinalCta, PageHero } from './PublicLayout';

export default function HowItWorksPage() {
  return (
    <>
      <PageHero title="How it works" intro="The path every campaign follows, and who does what at each step." />
      <div className="border-t border-border">
        <ol className="mx-auto max-w-3xl px-5 py-16">
          {STEPS.map(([title, text], i) => (
            <li key={title} className="relative flex gap-6 pb-12 last:pb-0">
              {i < STEPS.length - 1 && <span aria-hidden className="absolute left-[15px] top-9 h-[calc(100%-36px)] w-px bg-border" />}
              <span className="grid size-8 shrink-0 place-items-center rounded-full border border-border-strong font-mono text-xs tabular-nums text-fg-muted">{i + 1}</span>
              <div className="pt-1">
                <h2 className="text-lg font-medium">{title}</h2>
                <p className="mt-2 text-fg-muted">{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </div>
      <FinalCta />
    </>
  );
}
