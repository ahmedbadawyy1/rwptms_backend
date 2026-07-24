#!/usr/bin/env node
/**
 * Publish Team/Business plan products + prices to Stripe and sync IDs into billing DB.
 *
 * Usage (from rwptms/):
 *   node scripts/publish-plans-to-stripe.js
 *
 * Requires: STRIPE_SECRET_KEY, BILLING_DB_URL in .env
 */
require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const { Client } = require('pg');
const Stripe = require('stripe');

const CATALOG = [
  { slug: 'team', name: 'Team', tagline: 'Attendance & HR built in' },
  { slug: 'business', name: 'Business', tagline: 'Full productivity monitoring & reporting' },
];

async function main() {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) throw new Error('STRIPE_SECRET_KEY missing');
  const stripe = new Stripe(key, { apiVersion: '2026-06-24.dahlia' });
  const db = new Client({ connectionString: process.env.BILLING_DB_URL });
  await db.connect();

  await db.query(
    `UPDATE plans SET trial_days = 0, updated_at = NOW() WHERE slug IN ('team','business')`,
  );

  for (const meta of CATALOG) {
    const planRes = await db.query(
      `SELECT id, name, tagline, description, stripe_product_id FROM plans WHERE slug = $1 AND is_active = true`,
      [meta.slug],
    );
    const plan = planRes.rows[0];
    if (!plan) {
      console.warn(`skip missing plan ${meta.slug}`);
      continue;
    }

    let productId = plan.stripe_product_id;
    if (productId) {
      await stripe.products.update(productId, {
        name: plan.name || meta.name,
        description: plan.tagline || plan.description || meta.tagline,
        metadata: { planSlug: meta.slug },
      });
    } else {
      const product = await stripe.products.create({
        name: plan.name || meta.name,
        description: plan.tagline || plan.description || meta.tagline,
        metadata: { planSlug: meta.slug },
      });
      productId = product.id;
      await db.query(`UPDATE plans SET stripe_product_id = $1 WHERE id = $2`, [productId, plan.id]);
    }

    const pricings = await db.query(
      `SELECT id, interval, price_per_seat, currency, stripe_price_id
       FROM plan_pricing
       WHERE plan_id = $1 AND currency = 'usd' AND is_active = true`,
      [plan.id],
    );

    for (const pricing of pricings.rows) {
      const unitAmount = Math.round(parseFloat(pricing.price_per_seat) * 100);
      if (unitAmount <= 0) continue;

      if (pricing.stripe_price_id) {
        const existing = await stripe.prices.retrieve(pricing.stripe_price_id);
        if (existing.unit_amount === unitAmount && existing.active) {
          console.log(`ok ${meta.slug}/${pricing.interval} ${pricing.stripe_price_id}`);
          continue;
        }
        await stripe.prices.update(pricing.stripe_price_id, { active: false });
      }

      const created = await stripe.prices.create({
        product: productId,
        unit_amount: unitAmount,
        currency: pricing.currency,
        recurring: {
          interval: pricing.interval === 'annual' ? 'year' : 'month',
          usage_type: 'licensed',
        },
        metadata: { planSlug: meta.slug, interval: pricing.interval },
      });
      await db.query(`UPDATE plan_pricing SET stripe_price_id = $1 WHERE id = $2`, [
        created.id,
        pricing.id,
      ]);
      console.log(`published ${meta.slug}/${pricing.interval} -> ${created.id}`);
    }
  }

  await db.end();
  console.log('done');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
