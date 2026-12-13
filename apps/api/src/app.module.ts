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

/** Infrastructure shared by every domain module. */
@Global()
@Module({
  providers: [PrismaService, RedisService, RateLimitService, AuditService, RbacService, PolicyService, IdempotencyInterceptor, EmailService],
  exports: [PrismaService, RedisService, RateLimitService, AuditService, RbacService, PolicyService, IdempotencyInterceptor, EmailService],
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
  imports: [CoreModule, IdentityModule, OrgModule],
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
