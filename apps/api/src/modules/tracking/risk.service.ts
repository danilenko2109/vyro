import { Injectable } from '@nestjs/common';
import type { Tx } from '../../common/prisma.service.js';
import { newId } from '../../common/ids.js';
import { DomainEvents } from '../../common/events.js';

export type Detector = 'duplicate_click' | 'click_velocity' | 'bot_user_agent' | 'fast_conversion' | 'unattributed_conversion' | 'suspicious_click_conversion' | 'duplicate_conversion' | 'invalid_postback' | 'reconciliation_gap' | 'currency_mismatch';
const severityOf = (score: number) => (score >= 60 ? 'HIGH' : score >= 30 ? 'MEDIUM' : 'LOW');

/**
 * Records fraud and integrity signals for staff review. Signals never change money on their own:
 * they hold items for review (e.g. conversions stay PENDING) and surface in the risk queue.
 */
@Injectable()
export class RiskService {
  constructor(private readonly events: DomainEvents) {}

  async signal(tx: Tx, s: { organizationId: string; detector: Detector; subjectType: string; subjectId: string; score: number; evidence: Record<string, unknown> }) {
    const row = await tx.riskSignal.create({ data: { id: newId('riskSignal'), organizationId: s.organizationId, detector: s.detector, severity: severityOf(s.score) as never, subjectType: s.subjectType, subjectId: s.subjectId, score: s.score, evidence: s.evidence as never } });
    if (s.score >= 60) this.events.emit({ type: 'risk.signal', organizationId: s.organizationId, payload: { signalId: row.id, detector: s.detector, subjectType: s.subjectType, subjectId: s.subjectId, score: s.score } });
    return row;
  }
}
