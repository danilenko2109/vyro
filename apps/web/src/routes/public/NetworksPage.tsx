import { Badge } from '@/components/ui';
import { FinalCta, PageHero } from './PublicLayout';

/**
 * Only integrations that exist in the codebase are listed (spec §4.4). Add an entry here when a new
 * adapter ships and has been tested against the real network.
 */
const INTEGRATIONS = [
  {
    name: 'Server-to-server postback',
    description: 'Works with any affiliate or CPA network that can call a URL when a conversion happens. Each network gets its own postback URL.',
    status: 'Available',
    features: ['Conversion created, approved, rejected and reversed (chargeback) events', 'Click id matching within the attribution window', 'Duplicate postback detection', 'Request log for every postback', 'Automatic retry when a postback arrives before its click is processed'],
    requirements: ['The network must pass the click id it received from your tracking link back in the postback', 'Optional: restrict calls to the network’s IP addresses', 'Optional: HMAC-SHA256 signature with a secret shared with the network'],
  },
];

export default function NetworksPage() {
  return (
    <>
      <PageHero title="Affiliate networks and integrations" intro="How conversions get into VYRA. We list only integrations that are built and tested." />
      <div className="border-t border-border">
        <div className="mx-auto flex max-w-6xl flex-col gap-6 px-5 py-16">
          {INTEGRATIONS.map((i) => (
            <article key={i.name} className="rounded-lg border border-border bg-surface p-6">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="text-xl font-semibold">{i.name}</h2>
                <Badge tone="success" dot>{i.status}</Badge>
              </div>
              <p className="mt-2 max-w-3xl text-fg-muted">{i.description}</p>
              <div className="mt-6 grid grid-cols-1 gap-8 md:grid-cols-2">
                <div>
                  <h3 className="text-sm font-medium text-fg-subtle">Available features</h3>
                  <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm">{i.features.map((f) => <li key={f}>{f}</li>)}</ul>
                </div>
                <div>
                  <h3 className="text-sm font-medium text-fg-subtle">Connection requirements</h3>
                  <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-5 text-sm">{i.requirements.map((f) => <li key={f}>{f}</li>)}</ul>
                </div>
              </div>
            </article>
          ))}
          <p className="max-w-3xl text-sm text-fg-muted">Direct API connections to specific networks are added once the network provides API access and the connection has been tested end to end. Ask your manager if you work with a network that cannot send postbacks.</p>
        </div>
      </div>
      <FinalCta />
    </>
  );
}
