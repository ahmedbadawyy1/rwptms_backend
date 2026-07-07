import 'reflect-metadata';
import { DataSource } from 'typeorm';
import * as dotenv from 'dotenv';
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
} from '../entities';

dotenv.config();

export default new DataSource({
  type: 'postgres',
  url:
    process.env.BILLING_DB_URL ??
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
  ],
  migrations: ['apps/billing-svc/src/database/migrations/*.ts'],
});
