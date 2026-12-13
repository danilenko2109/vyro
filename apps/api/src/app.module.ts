import { Global, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { PrismaService } from './common/prisma.service.js';
import { RedisService } from './common/redis.service.js';
import { RateLimitService } from './common/rate-limit.service.js';
import { AllExceptionsFilter, EnvelopeInterceptor, RequestContextMiddleware } from './common/http.js';
import { IdempotencyInterceptor } from './common/idempotency.js';
import { AuditService } from './modules/audit/audit.service.js';
import { RbacService } from './modules/rbac/rbac.service.js';
import { PolicyService } from './modules/rbac/policy.service.js';
import { AuthService } from './modules/identity/auth.service.js';
import { AuthController } from './modules/identity/auth.controller.js';
import { AuthGuard } from './modules/identity/auth.guard.js';
import { TokensService } from './modules/identity/tokens.service.js';
import { EmailService } from './modules/identity/email.service.js';
import { UsersService } from './modules/org/users.service.js';
import { AuditController, MeController, RolesController, TeamsController, UsersController } from './modules/org/org.controller.js';
import { HealthController } from './modules/health/health.controller.js';
import { StorageService } from './common/storage.service.js';
import { DomainEvents } from './common/events.js';
import { OffersService } from './modules/offers/offers.service.js';
import { CreativesService } from './modules/offers/creatives.service.js';
import { CatalogController, CreativesController, OfferAccessController, OffersController } from './modules/offers/catalog.controller.js';
import { LedgerService } from './modules/finance/ledger.service.js';
import { FinanceService } from './modules/finance/finance.service.js';
import { ApprovalsService } from './modules/finance/approvals.service.js';
import { ReconciliationService } from './modules/finance/reconciliation.service.js';
import { FinanceController } from './modules/finance/finance.controller.js';
import { SettingsService } from './common/settings.service.js';
import { CampaignsService } from './modules/campaigns/campaigns.service.js';
import { CampaignsController } from './modules/campaigns/campaigns.controller.js';
import { QueueService } from './common/queue.service.js';
import { StatsService } from './modules/tracking/stats.service.js';
import { RiskService } from './modules/tracking/risk.service.js';
import { LinksService } from './modules/tracking/links.service.js';
import { ClicksService } from './modules/tracking/clicks.service.js';
import { ConversionsService } from './modules/tracking/conversions.service.js';
import { PostbacksService } from './modules/tracking/postbacks.service.js';
import { IntegrationsService } from './modules/tracking/integrations.service.js';
import { WorkerService } from './modules/tracking/worker.service.js';
import { PostbackController, RedirectController, TrackingController } from './modules/tracking/tracking.controller.js';
import { NotificationsService } from './modules/engagement/notifications.service.js';
import { NotificationsController } from './modules/engagement/notifications.controller.js';
import { SupportService } from './modules/engagement/support.service.js';
import { SupportController } from './modules/engagement/support.controller.js';
import { OperationsService } from './modules/operations/operations.service.js';
import { OperationsController } from './modules/operations/operations.controller.js';

/** Infrastructure shared by every domain module. */
@Global()
@Module({
  providers: [PrismaService, RedisService, RateLimitService, AuditService, RbacService, PolicyService, IdempotencyInterceptor, EmailService, StorageService, DomainEvents, SettingsService, QueueService, StatsService, RiskService],
  exports: [PrismaService, RedisService, RateLimitService, AuditService, RbacService, PolicyService, IdempotencyInterceptor, EmailService, StorageService, DomainEvents, SettingsService, QueueService, StatsService, RiskService],
})
export class CoreModule {}

@Module({
  providers: [AuthService, TokensService],
  controllers: [AuthController],
  exports: [AuthService, TokensService],
})
export class IdentityModule {}

@Module({
  providers: [UsersService],
  controllers: [MeController, UsersController, TeamsController, RolesController, AuditController],
  exports: [UsersService],
})
export class OrgModule {}

@Module({
  providers: [LedgerService, ApprovalsService, FinanceService, ReconciliationService],
  controllers: [FinanceController],
  exports: [LedgerService, ApprovalsService, FinanceService, ReconciliationService],
})
export class FinanceModule {}

@Module({
  providers: [OffersService, CreativesService],
  controllers: [OffersController, OfferAccessController, CatalogController, CreativesController],
  exports: [OffersService, CreativesService],
})
export class OffersModule {}

@Module({
  imports: [OffersModule, FinanceModule],
  providers: [CampaignsService],
  controllers: [CampaignsController],
  exports: [CampaignsService],
})
export class CampaignsModule {}

@Module({
  imports: [FinanceModule],
  providers: [LinksService, ClicksService, ConversionsService, PostbacksService, IntegrationsService, WorkerService],
  controllers: [RedirectController, PostbackController, TrackingController],
  exports: [LinksService, ClicksService, ConversionsService, PostbacksService, IntegrationsService, WorkerService],
})
export class TrackingModule {}

@Module({
  providers: [NotificationsService, SupportService],
  controllers: [NotificationsController, SupportController],
  exports: [NotificationsService, SupportService],
})
export class EngagementModule {}

@Module({
  providers: [OperationsService],
  controllers: [OperationsController],
  exports: [OperationsService],
})
export class OperationsModule {}

@Module({
  imports: [CoreModule, IdentityModule, OrgModule, FinanceModule, OffersModule, CampaignsModule, TrackingModule, EngagementModule, OperationsModule],
  controllers: [HealthController],
  providers: [
    { provide: APP_GUARD, useClass: AuthGuard },
    { provide: APP_INTERCEPTOR, useClass: EnvelopeInterceptor },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer.apply(RequestContextMiddleware).forRoutes('*');
  }
}
