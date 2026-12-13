import { Link } from 'react-router';
import { InlineAlert } from '@/components/ui';

/**
 * Legal texts. These are DRAFTS written from how the software actually behaves; the operating company,
 * governing law, contact details and commercial terms must be completed and reviewed by counsel before launch.
 */
function LegalPage({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <article className="mx-auto max-w-3xl px-5 py-16 sm:py-20">
      <h1 className="text-4xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-2 text-sm text-fg-subtle">Last updated {updated}</p>
      <div className="mt-6">
        <InlineAlert tone="warning" title="Draft pending legal review">
          This text describes how the platform handles data and accounts today. The operating company, contact details, governing law and commercial terms are not final.
        </InlineAlert>
      </div>
      <div className="mt-10 flex flex-col gap-8 text-fg-muted [&_h2]:text-xl [&_h2]:font-semibold [&_h2]:text-fg [&_li]:mt-1.5 [&_p]:mt-3 [&_ul]:mt-3 [&_ul]:list-disc [&_ul]:pl-5">
        {children}
      </div>
    </article>
  );
}

const UPDATED = '13 December 2026';

export function PrivacyPage() {
  return (
    <LegalPage title="Privacy policy" updated={UPDATED}>
      <section><h2>Who we are</h2><p>VYRA is operated by [operating company, registered address, registration number]. Contact for privacy questions: [privacy contact address].</p></section>
      <section>
        <h2>What we collect</h2>
        <ul>
          <li><strong className="text-fg">Account data:</strong> your name, email address, a one-way hash of your password, your time zone and, if you turn it on, an encrypted two-factor secret.</li>
          <li><strong className="text-fg">Session and security data:</strong> the IP address and browser user agent of each sign-in session, and an audit record of sign-ins and sensitive actions.</li>
          <li><strong className="text-fg">Business data:</strong> campaigns, creatives, comments, support messages, deposits, withdrawals with the payout details you enter, and ledger entries.</li>
          <li><strong className="text-fg">Tracking data about visitors to your campaigns:</strong> click time, sub-ids and UTM parameters, a coarse device, operating system and browser class, a country where the hosting provider supplies it, and a salted hash of the visitor’s IP address. The raw visitor IP address is not stored.</li>
        </ul>
      </section>
      <section>
        <h2>Why we use it</h2>
        <ul>
          <li>To provide the service you signed up for: running campaigns, attributing conversions, keeping your balance and paying you (performance of a contract).</li>
          <li>To keep accounts and money safe: detecting invalid traffic, preventing fraud and keeping an audit trail (legitimate interests and legal obligations).</li>
          <li>To send you service notifications you can configure in Settings. We do not send marketing email without consent.</li>
        </ul>
      </section>
      <section><h2>Who we share it with</h2><p>Your organization’s staff with the right permissions (for example your manager and finance staff), and service providers that host the platform, store files and deliver email, under data processing agreements. Advertisers and networks receive only the click id and the parameters you add to your tracking links. We do not sell personal data. [List of sub-processors to be completed.]</p></section>
      <section><h2>How long we keep it</h2><p>Account and financial records are kept for as long as your account exists and afterwards for the period required by accounting law. Ledger entries are never altered. Session records are kept for [period]. Retention periods for tracking data are configurable by the operator. [Final periods to be confirmed.]</p></section>
      <section><h2>Your rights</h2><p>Depending on where you live, you can ask for access to, correction of, or deletion of your personal data, object to processing, or ask for a copy in a portable format. Financial records we must keep by law cannot be deleted before the legal period ends. Contact [privacy contact address]; you can also complain to your data protection authority.</p></section>
      <section><h2>Cookies</h2><p>See the <Link to="/legal/cookies" className="text-accent hover:underline">cookie policy</Link>.</p></section>
    </LegalPage>
  );
}

export function TermsPage() {
  return (
    <LegalPage title="Terms of service" updated={UPDATED}>
      <section><h2>The agreement</h2><p>These terms are between you and [operating company] and apply when you create an account or use VYRA. If you use VYRA for a company, you confirm you can bind it.</p></section>
      <section>
        <h2>Your account</h2>
        <ul>
          <li>Give accurate information, keep your password secret and tell us about unauthorized use.</li>
          <li>Some actions, such as withdrawals, ask you to confirm your identity again.</li>
          <li>We may suspend an account to protect other users or funds, and will tell you why unless the law prevents it.</li>
        </ul>
      </section>
      <section>
        <h2>Traffic rules</h2>
        <ul>
          <li>Follow each offer’s restrictions, the rules of the advertising platforms you buy from, and the law where your traffic is shown.</li>
          <li>Do not hide or misrepresent traffic sources, generate fake clicks or conversions, manipulate attribution, or work around an advertiser’s restrictions.</li>
          <li>Conversions can be held, rejected or reversed when an advertiser or network rejects them or when traffic is found to be invalid. Reversed earnings are deducted from your balance.</li>
        </ul>
      </section>
      <section>
        <h2>Money</h2>
        <ul>
          <li>Your balance is recorded in a double-entry ledger you can view in your account. Campaign budgets are reserved when a campaign launches and unused amounts are released when it ends.</li>
          <li>Earnings become withdrawable after approval. Withdrawals are reviewed and may need additional checks. [Fees, minimum amounts, hold periods and payout schedule to be set by the operator.]</li>
        </ul>
      </section>
      <section><h2>Liability</h2><p>[Limitation of liability, warranties, indemnity, governing law and dispute resolution to be drafted by counsel.]</p></section>
      <section><h2>Changes</h2><p>We will notify you in the app before material changes to these terms take effect.</p></section>
    </LegalPage>
  );
}

export function CookiesPage() {
  return (
    <LegalPage title="Cookie policy" updated={UPDATED}>
      <section>
        <h2>Cookies we use</h2>
        <p>VYRA uses one cookie, and only after you sign in:</p>
        <div className="mt-4 overflow-x-auto rounded-md border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-surface text-fg"><tr><th className="px-3 py-2 font-medium">Name</th><th className="px-3 py-2 font-medium">Purpose</th><th className="px-3 py-2 font-medium">Duration</th><th className="px-3 py-2 font-medium">Type</th></tr></thead>
            <tbody><tr className="border-t border-border"><td className="px-3 py-2 font-mono text-xs">vyra_rt</td><td className="px-3 py-2">Keeps you signed in. It cannot be read by page scripts and is sent only to the sign-in service.</td><td className="px-3 py-2">Until you sign out, or up to 30 days</td><td className="px-3 py-2">Strictly necessary</td></tr></tbody>
          </table>
        </div>
      </section>
      <section><h2>No analytics or advertising cookies</h2><p>The VYRA website and app do not set analytics, advertising or third-party cookies, and do not use local storage for tracking. Because the only cookie is strictly necessary, no consent banner is shown. If that changes, we will ask for consent first.</p></section>
      <section><h2>Tracking links</h2><p>The campaign tracking links you send traffic through do not set cookies on visitors’ browsers. Clicks are recorded on the server, as described in the <Link to="/legal/privacy" className="text-accent hover:underline">privacy policy</Link>.</p></section>
    </LegalPage>
  );
}
