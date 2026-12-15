import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  Feature,
  Plan,
  PlanPricing,
  PlanFeature,
  PlanOffer,
  OrgSubscription,
  OrgFeatureOverride,
  EnterpriseLicense,
  BillingEvent,
  OrgUsageSnapshot,
  OrgAddonPurchase,
} from './entities';
import { BillingSvcController } from './billing-svc.controller';
import { StripeWebhookController } from './stripe-webhook.controller';
import { BillingService } from './services/billing.service';
import { QuotaService } from './services/quota.service';
import { StripeService } from './services/stripe.service';
import { SeedService } from './services/seed.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('BILLING_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5455/rwptms_billing',
        entities: [
          Feature,
          Plan,
          PlanPricing,
          PlanFeature,
          PlanOffer,
          OrgSubscription,
          OrgFeatureOverride,
          EnterpriseLicense,
          BillingEvent,
          OrgUsageSnapshot,
          OrgAddonPurchase,
        ],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Feature,
      Plan,
      PlanPricing,
      PlanFeature,
      PlanOffer,
      OrgSubscription,
      OrgFeatureOverride,
      EnterpriseLicense,
      BillingEvent,
      OrgUsageSnapshot,
      OrgAddonPurchase,
    ]),
  ],
  controllers: [BillingSvcController, StripeWebhookController],
  providers: [
    BillingService,
    QuotaService,
    StripeService,
    SeedService,
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'USER_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'PROJECT_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'SCREENSHOT_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class BillingSvcModule {}
