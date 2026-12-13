import { Banknote, Bot, Gauge, LayoutGrid, Megaphone, Network, ShieldCheck, Target, Users, type LucideIcon } from 'lucide-react';

/** Product facts shown on the public site. Keep in step with what the platform actually does. */
export const STEPS: Array<[string, string]> = [
  ['Register your account', 'Sign up with your email and confirm it. Two-factor authentication is available for sign-in and sensitive actions.'],
  ['Discover available offers', 'Browse offers by vertical, country, device and payout model. Some offers are open to everyone; others need the advertiser’s approval.'],
  ['Create a traffic campaign', 'Start a draft from an offer and pick your traffic source. The draft saves as you go.'],
  ['Configure targeting and budget', 'Set countries, devices, schedule, creatives, tracking parameters and a total and daily budget.'],
  ['Submit the campaign', 'The system checks offer restrictions, creative approval and available balance before the campaign goes to review.'],
  ['Launch traffic after approval', 'Your manager approves, rejects or asks for changes with a reason. On launch, the budget is reserved from your balance.'],
  ['Track conversions', 'Send traffic through your tracking link. Advertisers and networks report conversions back by signed server-to-server postback.'],
  ['Analyze performance', 'Clicks, conversions, spend, revenue, profit, ROI and EPC by day, campaign, offer, country, device and traffic source.'],
  ['Receive settlements according to agreed terms', 'Approved earnings become withdrawable. Withdrawals are reviewed by finance, and larger ones need a second approver.'],
];

export interface Feature { id: string; icon: LucideIcon; title: string; summary: string; points: string[]; status?: 'in-development' }

export const FEATURES: Feature[] = [
  { id: 'offers', icon: LayoutGrid, title: 'Offer Marketplace', summary: 'A catalog of offers with the details buyers need before spending money.',
    points: ['Payout model (CPA, CPL, CPS, CPI, RevShare, Hybrid), amount and currency', 'Allowed countries, devices and traffic sources, with restrictions shown up front', 'Favorites, search and filters', 'Access requests for offers that need advertiser approval'] },
  { id: 'campaigns', icon: Megaphone, title: 'Campaign Management', summary: 'A guided setup and a controlled lifecycle from draft to completion.',
    points: ['Step-by-step setup with validation on every step', 'Review by your manager with reasons for every decision', 'Budget reserved on launch and released when a campaign ends', 'Status history and comments on every campaign'] },
  { id: 'tracking', icon: Target, title: 'Traffic Tracking', summary: 'Tracking links that record each click and pass a click id to the advertiser.',
    points: ['Unique tracking links per campaign with sub-ids and UTM parameters', 'Device class and, where your CDN provides it, country', 'Duplicate and high-velocity clicks are flagged for review, not silently dropped', 'Pausing a campaign stops its links immediately'] },
  { id: 'analytics', icon: Gauge, title: 'Conversion Analytics', summary: 'Numbers computed on the server from recorded clicks, conversions and spend.',
    points: ['Clicks, unique clicks, conversions, revenue, spend, profit, ROI, CR and EPC', 'Breakdowns by date, campaign, offer, country, device and traffic source', 'Each conversion shows its attribution and status history'] },
  { id: 'finance', icon: Banknote, title: 'Financial Management', summary: 'Balances backed by a double-entry ledger, not an editable number.',
    points: ['Available, reserved, pending and approved earnings kept separately', 'Deposits by bank transfer, confirmed by two finance staff', 'Withdrawals with identity confirmation and finance review', 'Every movement traceable in your ledger'] },
  { id: 'networks', icon: Network, title: 'Affiliate Network Integrations', summary: 'Conversions arrive by server-to-server postback, verified before anyone is paid.',
    points: ['A postback URL per network, with optional IP allowlist and HMAC signature', 'Duplicate postbacks detected; risky conversions held for review', 'A log of every postback received'] },
  { id: 'managers', icon: Users, title: 'Manager Assistance', summary: 'A named manager who reviews your campaigns and answers your questions.',
    points: ['Campaign review with clear reasons', 'Support tickets with replies in the app and notifications', 'Managers only see the customers assigned to them'] },
  { id: 'telegram', icon: Bot, title: 'Telegram Operations', summary: 'Manager tools in Telegram: reviews, approvals and support on the same backend as the web panel.',
    points: ['Secure account linking', 'Approvals with explicit confirmation', 'Notifications for the events you choose'], status: 'in-development' },
];

export const SECURITY: Array<[LucideIcon, string, string]> = [
  [ShieldCheck, 'Server-side permissions', 'Every action is authorized on the server by role and by which customers you are allowed to see.'],
  [Banknote, 'Ledger integrity', 'Money moves only through balanced, append-only ledger entries; corrections are new entries, never edits.'],
  [Users, 'Four-eyes on money', 'Deposit confirmations, adjustments and larger withdrawals need a second authorized person.'],
  [Target, 'Audit trail', 'Sign-ins, approvals, financial actions and permission changes are written to an audit log.'],
];
