import { ulid } from 'ulid';

/** Prefixed, sortable ids (e.g. usr_01J…). Prefixes make ids self-describing in logs and support. */
export const PREFIX = {
  user: 'usr', session: 'ses', verification: 'ver', org: 'org', workspace: 'wsp', membership: 'mem', team: 'team',
  assignment: 'asg', role: 'role', audit: 'aud', note: 'note', tag: 'tag', tgLink: 'tgl', tg: 'tg', notification: 'ntf',
  offer: 'ofr', advertiser: 'adv', network: 'net', category: 'cat', creative: 'crv', trafficSource: 'trs', restriction: 'rst',
  campaign: 'cmp', approval: 'apv', statusHistory: 'csh', comment: 'cmt', trackingLink: 'tlk', conversion: 'cnv', postback: 'pbk',
  wallet: 'wal', ledgerAccount: 'lac', ledgerTx: 'ltx', ledgerEntry: 'len', deposit: 'dep', withdrawal: 'wdr', approvalRequest: 'apr',
  withdrawalEvent: 'wev', adjustment: 'adj', refund: 'rfd', settlement: 'stl', trackingEvent: 'tev', reconciliation: 'rec', reconciliationItem: 'rci',
  ticket: 'tkt', message: 'msg', task: 'task', integration: 'int', accessRequest: 'oar', riskSignal: 'rsg', riskCase: 'rcs', credential: 'crd', conversionEvent: 'cev', integrationLog: 'ilg', notificationDelivery: 'ndl',
} as const;

export const newId = (kind: keyof typeof PREFIX) => `${PREFIX[kind]}_${ulid().toLowerCase()}`;
/** Click ids are bare ULIDs: they travel through third-party networks as click_id. */
export const newClickId = () => ulid();
