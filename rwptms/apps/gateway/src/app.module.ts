import { Module, NestModule, MiddlewareConsumer, Scope } from '@nestjs/common';
import { TenantResolverMiddleware } from './common/middleware/tenant-resolver.middleware';
import { OrgRateLimitMiddleware } from './common/middleware/org-rate-limit.middleware';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { PassportModule } from '@nestjs/passport';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD, APP_FILTER, APP_INTERCEPTOR, APP_PIPE } from '@nestjs/core';
import { CacheModule } from '@nestjs/cache-manager';
import { GatewayModule } from './gateway.module';
import { GlobalExceptionFilter } from '@rwptms/shared';
import { RequestIdInterceptor, TimeoutInterceptor } from '@rwptms/shared';
import { JwtStrategy } from './auth/jwt.strategy';
import { PlatformJwtStrategy } from './auth/platform-jwt.strategy';
import { MeetJwtStrategy } from './auth/meet-jwt.strategy';
import { MultipartSkipValidationInterceptor } from './common/interceptors/multipart-skip-validation.interceptor';
import { MultipartAwareValidationPipe } from './common/pipes/multipart-aware-validation.pipe';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    CacheModule.register({ isGlobal: true }),
    // Must be named `default` so @Throttle({ default: ... }) overrides apply.
    // (Previously named `global`, so route limits were ignored and every IP
    // shared one 1000/15min bucket — waiting-room polls hit ThrottlerException.)
    ThrottlerModule.forRoot([{ name: 'default', ttl: 900 * 1000, limit: 1000 }]),
    PassportModule.register({ defaultStrategy: 'jwt' }),
    JwtModule.registerAsync({
      useFactory: (config: ConfigService) => {
        const publicKey = config.get<string>('JWT_PUBLIC_KEY');
        return {
          publicKey,
          signOptions: { algorithm: 'RS256' as const },
          verifyOptions: { algorithms: ['RS256'] },
        };
      },
      inject: [ConfigService],
    }),
    GatewayModule,
  ],
  providers: [
    OrgRateLimitMiddleware,
    JwtStrategy,
    PlatformJwtStrategy,
    MeetJwtStrategy,
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: GlobalExceptionFilter },
    {
      provide: APP_PIPE,
      useClass: MultipartAwareValidationPipe,
      scope: Scope.REQUEST,
    },
    { provide: APP_INTERCEPTOR, useClass: MultipartSkipValidationInterceptor },
    { provide: APP_INTERCEPTOR, useClass: RequestIdInterceptor },
    { provide: APP_INTERCEPTOR, useClass: TimeoutInterceptor },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(TenantResolverMiddleware, OrgRateLimitMiddleware)
      .forRoutes('*');
  }
}
