export interface Person { membershipId: string; displayName: string }
export interface Ticket {
  id: string; number: number; subject: string; category: string; priority: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT'; status: string;
  requester: Person | null; assignee: Person | null; related: { type: string; id: string } | null;
  firstResponseAt: string | null; resolvedAt: string | null; createdAt: string; updatedAt: string;
  lastMessageAt?: string; awaitingReplyFrom?: 'support' | 'customer';
}
export interface TicketMessage { id: string; body: string; isInternal: boolean; channel: string; createdAt: string; author: Person | null; fromSupport: boolean }
export interface TicketDetail extends Ticket { messages: TicketMessage[]; canReplyAsStaff: boolean; canManage: boolean }

export const TICKET_CATEGORIES: Record<string, string> = {
  account: 'Account and access', campaign: 'Campaigns', finance: 'Deposits and withdrawals', tracking: 'Tracking and postbacks', offer: 'Offers', technical: 'Technical problem', other: 'Something else',
};
export const PRIORITY_LABEL: Record<Ticket['priority'], string> = { LOW: 'Low', NORMAL: 'Normal', HIGH: 'High', URGENT: 'Urgent' };
