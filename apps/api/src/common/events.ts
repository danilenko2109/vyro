import { Injectable, Logger } from '@nestjs/common';

/**
 * In-process domain events (campaign.status_changed, offer.updated, …). Handlers run after the
 * originating transaction commits; failures are logged, never propagated to the caller.
 * Notifications, tracking-cache invalidation and Telegram fan-out subscribe here.
 */
export interface DomainEvent { type: string; organizationId: string; payload: Record<string, unknown> }
type Handler = (e: DomainEvent) => Promise<void> | void;

@Injectable()
export class DomainEvents {
  private readonly log = new Logger('DomainEvents');
  private readonly handlers = new Map<string, Handler[]>();

  on(type: string, h: Handler) {
    this.handlers.set(type, [...(this.handlers.get(type) ?? []), h]);
  }

  emit(e: DomainEvent) {
    for (const h of [...(this.handlers.get(e.type) ?? []), ...(this.handlers.get('*') ?? [])]) {
      Promise.resolve()
        .then(() => h(e))
        .catch((err) => this.log.error(`Handler for ${e.type} failed: ${(err as Error).message}`));
    }
  }
}
