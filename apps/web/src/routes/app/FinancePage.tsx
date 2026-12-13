import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownToLine, ArrowUpFromLine, Copy } from 'lucide-react';
import { parseDecimal } from '@vyra/shared';
import { Button, DataTable, Dialog, ErrorState, Field, InlineAlert, Input, KeyValue, Money, NativeSelect, PageHeader, StatStrip, StatusBadge, TabPanel, Tabs, toast, toastError, type Column } from '@/components/ui';
import { useStepUp } from '@/components/StepUp';
import { api, apiPage, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useWallet } from '@/lib/hooks';
import { formatDateTime, formatMoney } from '@/lib/format';

interface Deposit { id: string; amountMinor: string; currency: string; status: string; providerReference: string; createdAt: string; paymentInstructions: Record<string, string> | null; failureReason: string | null }
interface Withdrawal { id: string; amountMinor: string; feeMinor: string; currency: string; paymentMethod: string; destination: Record<string, string> | null; status: string; rejectionReason: string | null; providerReference: string | null; createdAt: string; paidAt: string | null }
interface LedgerTx { id: string; type: string; status: string; description: string; postedAt: string; reversesId: string | null; entries: Array<{ accountType: string; userSide: boolean; direction: 'D' | 'C'; amountMinor: string; currency: string }> }

const ACCOUNT_LABEL: Record<string, string> = { AVAILABLE: 'Available', RESERVED: 'Reserved', PENDING_EARNINGS: 'Pending earnings', APPROVED_EARNINGS: 'Approved earnings', WITHDRAWAL_HOLD: 'Withdrawal hold' };
const METHODS: Record<string, { label: string; fields: Array<{ key: string; label: string }> }> = {
  bank_transfer: { label: 'Bank transfer', fields: [{ key: 'holder', label: 'Account holder' }, { key: 'iban', label: 'IBAN' }, { key: 'bic', label: 'BIC / SWIFT (optional)' }] },
  usdt_trc20: { label: 'USDT (TRC-20)', fields: [{ key: 'address', label: 'Wallet address' }] },
};

export default function FinancePage() {
  const me = useAuth((s) => s.me)!;
  const base = me.memberships.find((m) => m.membershipId === me.activeMembershipId)?.organization.baseCurrency ?? 'USD';
  const wallet = useWallet();
  const [tab, setTab] = useState('ledger');
  const [depositOpen, setDepositOpen] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const balances = wallet.data?.balances.length ? wallet.data.balances : [{ currency: base, availableMinor: '0', reservedMinor: '0', pendingEarningsMinor: '0', approvedEarningsMinor: '0', withdrawalHoldMinor: '0', withdrawableMinor: '0', paidMinor: '0' }];
  return (
    <>
      <PageHeader title="Finance" description="Balances are calculated by the server from an immutable ledger."
        actions={<>
          <Button variant="secondary" icon={<ArrowUpFromLine className="size-4" />} onClick={() => setWithdrawOpen(true)}>Withdraw</Button>
          <Button icon={<ArrowDownToLine className="size-4" />} onClick={() => setDepositOpen(true)}>Add funds</Button>
        </>} />
      {wallet.error ? <ErrorState error={wallet.error} onRetry={() => wallet.refetch()} /> : balances.map((b) => (
        <div key={b.currency} className="mb-3">
          {balances.length > 1 && <p className="mb-1 text-xs text-fg-muted">{b.currency}</p>}
          <StatStrip loading={wallet.isLoading} items={[
            { label: 'Available', value: <Money value={formatMoney(b.availableMinor, b.currency)} /> },
            { label: 'Reserved', value: <Money value={formatMoney(b.reservedMinor, b.currency)} /> },
            { label: 'Pending earnings', value: <Money value={formatMoney(b.pendingEarningsMinor, b.currency)} /> },
            { label: 'Approved earnings', value: <Money value={formatMoney(b.approvedEarningsMinor, b.currency)} /> },
            { label: 'In withdrawal', value: <Money value={formatMoney(b.withdrawalHoldMinor, b.currency)} /> },
            { label: 'Paid out', value: <Money value={formatMoney(b.paidMinor, b.currency)} /> },
          ]} />
        </div>
      ))}
      <div className="mt-4">
        <Tabs value={tab} onValueChange={setTab} tabs={[{ value: 'ledger', label: 'Transactions' }, { value: 'deposits', label: 'Deposits' }, { value: 'withdrawals', label: 'Withdrawals' }]}>
          <TabPanel value="ledger"><Ledger /></TabPanel>
          <TabPanel value="deposits"><Deposits /></TabPanel>
          <TabPanel value="withdrawals"><Withdrawals /></TabPanel>
        </Tabs>
      </div>
      <DepositDialog open={depositOpen} onOpenChange={setDepositOpen} currency={base} />
      <WithdrawDialog open={withdrawOpen} onOpenChange={setWithdrawOpen} currency={base} available={balances.find((b) => b.currency === base)?.withdrawableMinor ?? '0'} />
    </>
  );
}

function Ledger() {
  const list = useInfiniteQuery({
    queryKey: ['ledger'],
    queryFn: ({ pageParam }) => apiPage<LedgerTx>('/finance/ledger', { query: { limit: 50, cursor: pageParam } }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (l) => l.meta.nextCursor ?? undefined,
  });
  const columns: Column<LedgerTx>[] = [
    { id: 'date', header: 'Date', cell: (t) => <span className="text-fg-muted">{formatDateTime(t.postedAt)}</span> },
    { id: 'desc', header: 'Description', cell: (t) => <span>{t.description}{t.reversesId && <span className="text-fg-subtle"> (reversal)</span>}</span> },
    // User-side accounts are liabilities of the platform: a credit increases them, a debit decreases them.
    { id: 'moves', header: 'Balance changes', align: 'right', cell: (t) => (
      <div className="flex flex-col items-end gap-0.5">
        {t.entries.filter((e) => e.userSide).map((e, i) => (
          <span key={i} className="tabular text-xs"><Money value={formatMoney(e.direction === 'C' ? e.amountMinor : `-${e.amountMinor}`, e.currency, { sign: true })} /> <span className="text-fg-subtle">{ACCOUNT_LABEL[e.accountType] ?? e.accountType}</span></span>
        ))}
      </div>
    ) },
  ];
  return (
    <>
      <DataTable columns={columns} rows={list.data?.pages.flatMap((p) => p.data)} rowKey={(t) => t.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} empty={<div className="py-10 text-center text-sm text-fg-muted">No transactions yet.</div>} />
      {list.hasNextPage && <div className="mt-3 flex justify-center"><Button variant="secondary" loading={list.isFetchingNextPage} onClick={() => list.fetchNextPage()}>Load more</Button></div>}
    </>
  );
}

function Deposits() {
  const qc = useQueryClient();
  const [open, setOpen] = useState<Deposit | null>(null);
  const list = useQuery({ queryKey: ['deposits'], queryFn: () => api<Deposit[]>('/deposits') });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/deposits/${id}/cancel`, { method: 'POST' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['deposits'] }); setOpen(null); toast.success('Deposit cancelled'); }, onError: (e) => toastError(e) });
  const columns: Column<Deposit>[] = [
    { id: 'date', header: 'Created', cell: (d) => <span className="text-fg-muted">{formatDateTime(d.createdAt)}</span> },
    { id: 'ref', header: 'Reference', cell: (d) => <code className="text-xs">{d.providerReference}</code> },
    { id: 'amount', header: 'Amount', numeric: true, align: 'right', cell: (d) => formatMoney(d.amountMinor, d.currency) },
    { id: 'status', header: 'Status', cell: (d) => <StatusBadge status={d.status} /> },
  ];
  return (
    <>
      <DataTable columns={columns} rows={list.data} rowKey={(d) => d.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} onRowOpen={setOpen} empty={<div className="py-10 text-center text-sm text-fg-muted">No deposits yet.</div>} />
      {open && (
        <Dialog open onOpenChange={(o) => !o && setOpen(null)} title={`Deposit ${open.providerReference}`}
          footer={['CREATED', 'AWAITING_PAYMENT'].includes(open.status) ? <Button variant="danger" loading={cancel.isPending} onClick={() => cancel.mutate(open.id)}>Cancel deposit</Button> : undefined}>
          <KeyValue items={[['Amount', formatMoney(open.amountMinor, open.currency)], ['Status', <StatusBadge key="s" status={open.status} />], ['Failure reason', open.failureReason]]} />
          {open.paymentInstructions && open.status === 'AWAITING_PAYMENT' && <div className="mt-4"><Instructions ins={open.paymentInstructions} amount={formatMoney(open.amountMinor, open.currency)} /></div>}
        </Dialog>
      )}
    </>
  );
}

function Instructions({ ins, amount }: { ins: Record<string, string>; amount: string }) {
  const copy = (v: string) => navigator.clipboard.writeText(v).then(() => toast.success('Copied'));
  const row = (label: string, v?: string) => v ? [label, <span key={label} className="inline-flex items-center gap-1"><span className="break-all">{v}</span><button aria-label={`Copy ${label}`} onClick={() => copy(v)} className="text-fg-subtle hover:text-fg"><Copy className="size-3.5" /></button></span>] as [string, React.ReactNode] : null;
  return (
    <div className="flex flex-col gap-3">
      <InlineAlert tone="info" title="Transfer instructions">Send exactly {amount} and put the reference in the payment description. Funds appear after our finance team confirms receipt.</InlineAlert>
      <KeyValue items={[row('Beneficiary', ins.beneficiary), row('IBAN', ins.iban), row('BIC', ins.bic), row('Bank', ins.bankName), row('Reference', ins.reference)].filter((x): x is [string, React.ReactNode] => !!x)} />
      {ins.referenceHint && <p className="text-xs text-fg-muted">{ins.referenceHint}</p>}
    </div>
  );
}

function DepositDialog({ open, onOpenChange, currency }: { open: boolean; onOpenChange: (v: boolean) => void; currency: string }) {
  const qc = useQueryClient();
  const [amount, setAmount] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Deposit | null>(null);
  const create = useMutation({
    mutationFn: (amountMinor: string) => api<Deposit>('/deposits', { method: 'POST', idempotent: true, body: { amountMinor, currency, method: 'bank_transfer' } }),
    onSuccess: (d) => { setCreated(d); void qc.invalidateQueries({ queryKey: ['deposits'] }); },
    onError: (e) => setError(e instanceof ApiError && e.code === 'INTEGRATION_NOT_CONFIGURED' ? 'Deposits are not available yet: payment details have not been set up. Please contact support.' : e instanceof ApiError ? e.message : 'Request failed'),
  });
  const close = (v: boolean) => { onOpenChange(v); if (!v) { setCreated(null); setAmount(''); setError(null); } };
  const submit = () => {
    setError(null);
    let minor: bigint;
    try { minor = parseDecimal(amount.trim(), currency); } catch { setError('Enter an amount like 500 or 500.00'); return; }
    if (minor <= 0n) { setError('Enter an amount greater than zero'); return; }
    create.mutate(minor.toString());
  };
  return (
    <Dialog open={open} onOpenChange={close} title="Add funds" description="Bank transfer. Card and crypto top-ups are not connected yet."
      footer={created ? <Button onClick={() => close(false)}>Done</Button> : <><Button variant="ghost" onClick={() => close(false)}>Cancel</Button><Button loading={create.isPending} onClick={submit}>Get transfer details</Button></>}>
      {created ? <Instructions ins={created.paymentInstructions ?? {}} amount={formatMoney(created.amountMinor, created.currency)} /> : (
        <form onSubmit={(e) => { e.preventDefault(); submit(); }} className="flex flex-col gap-3">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label={`Amount (${currency})`}><Input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        </form>
      )}
    </Dialog>
  );
}

function Withdrawals() {
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['withdrawals'], queryFn: () => api<Withdrawal[]>('/withdrawals') });
  const cancel = useMutation({ mutationFn: (id: string) => api(`/withdrawals/${id}/cancel`, { method: 'POST' }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['withdrawals'] }); void qc.invalidateQueries({ queryKey: ['wallet'] }); toast.success('Withdrawal cancelled; funds returned'); }, onError: (e) => toastError(e) });
  const columns: Column<Withdrawal>[] = [
    { id: 'date', header: 'Requested', cell: (w) => <span className="text-fg-muted">{formatDateTime(w.createdAt)}</span> },
    { id: 'method', header: 'Method', cell: (w) => <span>{METHODS[w.paymentMethod]?.label ?? w.paymentMethod} <span className="text-fg-subtle">{Object.values(w.destination ?? {}).join(' ')}</span></span> },
    { id: 'amount', header: 'Amount', numeric: true, align: 'right', cell: (w) => formatMoney(w.amountMinor, w.currency) },
    { id: 'status', header: 'Status', cell: (w) => <span className="inline-flex flex-col items-start"><StatusBadge status={w.status} />{w.rejectionReason && <span className="text-xs text-fg-subtle">{w.rejectionReason}</span>}</span> },
    { id: 'act', header: '', align: 'right', cell: (w) => ['REQUESTED', 'UNDER_REVIEW'].includes(w.status) ? <Button size="sm" variant="ghost" loading={cancel.isPending && cancel.variables === w.id} onClick={(e) => { e.stopPropagation(); cancel.mutate(w.id); }}>Cancel</Button> : null },
  ];
  return <DataTable columns={columns} rows={list.data} rowKey={(w) => w.id} loading={list.isLoading} error={list.error} onRetry={() => list.refetch()} empty={<div className="py-10 text-center text-sm text-fg-muted">No withdrawals yet.</div>} />;
}

function WithdrawDialog({ open, onOpenChange, currency, available }: { open: boolean; onOpenChange: (v: boolean) => void; currency: string; available: string }) {
  const qc = useQueryClient();
  const stepUp = useStepUp();
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('bank_transfer');
  const [dest, setDest] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const close = (v: boolean) => { onOpenChange(v); if (!v) { setAmount(''); setDest({}); setError(null); } };
  const submit = async () => {
    setError(null);
    let minor: bigint;
    try { minor = parseDecimal(amount.trim(), currency); } catch { setError('Enter an amount like 100 or 100.00'); return; }
    const destination = Object.fromEntries(Object.entries(dest).filter(([, v]) => v.trim()).map(([k, v]) => [k, v.trim()]));
    if (METHODS[method]!.fields.some((f) => !f.label.includes('optional') && !destination[f.key])) { setError('Fill in the payout details'); return; }
    setBusy(true);
    const key = crypto.randomUUID();
    try {
      await stepUp.run(() => api('/withdrawals', { method: 'POST', idempotent: key, body: { amountMinor: minor.toString(), currency, paymentMethod: method, destination } }));
      toast.success('Withdrawal requested. The amount is on hold until it is processed.');
      void qc.invalidateQueries({ queryKey: ['withdrawals'] }); void qc.invalidateQueries({ queryKey: ['wallet'] }); void qc.invalidateQueries({ queryKey: ['ledger'] });
      close(false);
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'STEP_UP_CANCELLED')) setError(e instanceof ApiError ? e.message : 'Request failed');
    } finally { setBusy(false); }
  };
  return (
    <>
      <Dialog open={open} onOpenChange={close} title="Withdraw funds" description={<>Available to withdraw: <span className="tabular text-fg">{formatMoney(available, currency)}</span></>}
        footer={<><Button variant="ghost" onClick={() => close(false)}>Cancel</Button><Button loading={busy} onClick={submit}>Request withdrawal</Button></>}>
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }} className="flex flex-col gap-3">
          {error && <InlineAlert tone="danger">{error}</InlineAlert>}
          <Field label={`Amount (${currency})`}><Input inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
          <Field label="Method"><NativeSelect value={method} onChange={(e) => { setMethod(e.target.value); setDest({}); }}>{Object.entries(METHODS).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}</NativeSelect></Field>
          {METHODS[method]!.fields.map((f) => <Field key={f.key} label={f.label}><Input value={dest[f.key] ?? ''} onChange={(e) => setDest({ ...dest, [f.key]: e.target.value })} maxLength={200} /></Field>)}
          <p className="text-xs text-fg-muted">Large withdrawals are checked by two finance staff members before payout.</p>
        </form>
      </Dialog>
      {stepUp.dialog}
    </>
  );
}
