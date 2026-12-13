import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmDialog, DataTable, Field, Input, StatusBadge } from './index';
import { formatMoney, formatPercent } from '@/lib/format';

describe('DataTable', () => {
  const rows = [{ id: 'a', name: 'Alpha' }, { id: 'b', name: 'Beta' }];
  const columns = [{ id: 'name', header: 'Name', sortKey: 'name', cell: (r: { name: string }) => r.name }];

  it('opens rows with Enter and moves with arrow keys', async () => {
    const onOpen = vi.fn();
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} onRowOpen={onOpen} />);
    const [first, second] = screen.getAllByRole('row').slice(1);
    first!.focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(second).toHaveFocus();
    await userEvent.keyboard('{Enter}');
    expect(onOpen).toHaveBeenCalledWith(rows[1]);
  });

  it('toggles server sort direction and exposes aria-sort', async () => {
    const onSort = vi.fn();
    render(<DataTable columns={columns} rows={rows} rowKey={(r) => r.id} sort={{ key: 'name', dir: 'desc' }} onSortChange={onSort} />);
    expect(screen.getByRole('columnheader', { name: /name/i })).toHaveAttribute('aria-sort', 'descending');
    await userEvent.click(screen.getByRole('button', { name: /name/i }));
    expect(onSort).toHaveBeenCalledWith({ key: 'name', dir: 'asc' });
  });

  it('shows the empty state when there are no rows', () => {
    render(<DataTable columns={columns} rows={[] as typeof rows} rowKey={(r) => r.id} />);
    expect(screen.getByText('Nothing here yet')).toBeInTheDocument();
  });
});

describe('ConfirmDialog', () => {
  it('keeps confirm disabled until a reason is entered and passes the reason', async () => {
    const onConfirm = vi.fn();
    render(<ConfirmDialog open onOpenChange={() => {}} title="Reject campaign?" reasonRequired confirmLabel="Reject" onConfirm={onConfirm} />);
    const btn = screen.getByRole('button', { name: 'Reject' });
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByLabelText(/reason/i), 'Landing page violates policy');
    expect(btn).toBeEnabled();
    await userEvent.click(btn);
    expect(onConfirm).toHaveBeenCalledWith('Landing page violates policy');
  });
});

describe('Field', () => {
  it('wires label, error and aria attributes, and has no axe violations', async () => {
    const { container } = render(<Field label="Budget" error="Enter an amount"><Input /></Field>);
    const input = screen.getByLabelText('Budget');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Enter an amount');
    const results = await axe(container);
    expect(results.violations).toEqual([]);
  });
});

describe('formatting', () => {
  it('formats money from minor units without floats', () => {
    expect(formatMoney('123456789012345678', 'USD')).toBe('$1,234,567,890,123,456.78');
    expect(formatMoney(-5n, 'USD')).toBe('−$0.05');
    expect(formatMoney('1000', 'USD', { sign: true })).toBe('+$10.00');
  });
  it('never renders NaN for zero denominators', () => {
    expect(formatPercent(5, 0)).toBe('—');
  });
  it('labels statuses for humans', () => {
    render(<StatusBadge status="PENDING_REVIEW" />);
    expect(screen.getByText('Pending review')).toBeInTheDocument();
  });
});
