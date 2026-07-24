import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Feature } from '../entities/feature.entity';
import { Plan } from '../entities/plan.entity';
import { PlanFeature } from '../entities/plan-feature.entity';
import { PlanPricing } from '../entities/plan-pricing.entity';

const FEATURES: Array<{
  key: string;
  name: string;
  category: string;
  sortOrder: number;
  meteringType?: string;
  defaultLimitUnit?: string;
  usageMetricKey?: string;
}> = [
  { key: 'core.pm', name: 'Projects & Kanban', category: 'pm', sortOrder: 1, meteringType: 'boolean' },
  { key: 'core.chat', name: 'Team Chat', category: 'pm', sortOrder: 2, meteringType: 'boolean' },
  { key: 'core.mobile', name: 'Mobile App', category: 'pm', sortOrder: 3, meteringType: 'boolean' },
  { key: 'pm.scrum', name: 'Sprints & Scrum', category: 'pm', sortOrder: 4, meteringType: 'boolean' },
  { key: 'pm.epics', name: 'Epics & Backlog', category: 'pm', sortOrder: 5, meteringType: 'boolean' },
  { key: 'hr.attendance', name: 'Check-in / Check-out', category: 'hr', sortOrder: 10, meteringType: 'boolean' },
  { key: 'hr.leave', name: 'Leave Requests', category: 'hr', sortOrder: 11, meteringType: 'boolean' },
  { key: 'hr.shifts', name: 'Shifts & Schedules', category: 'hr', sortOrder: 12, meteringType: 'boolean' },
  { key: 'hr.disputes', name: 'Attendance Disputes', category: 'hr', sortOrder: 13, meteringType: 'boolean' },
  { key: 'monitor.agent', name: 'Desktop Agent', category: 'monitor', sortOrder: 20, meteringType: 'boolean' },
  {
    key: 'monitor.screenshots',
    name: 'Screenshots',
    category: 'monitor',
    sortOrder: 21,
    meteringType: 'count',
    defaultLimitUnit: 'per_month',
    usageMetricKey: 'monitor.screenshots',
  },
  { key: 'reports.productivity', name: 'Productivity Reports', category: 'reports', sortOrder: 30, meteringType: 'boolean' },
  {
    key: 'reports.exports',
    name: 'PDF / CSV Exports',
    category: 'reports',
    sortOrder: 31,
    meteringType: 'count',
    defaultLimitUnit: 'per_month',
    usageMetricKey: 'reports.exports',
  },
  {
    key: 'collab.voice',
    name: 'Voice Rooms',
    category: 'collab',
    sortOrder: 40,
    meteringType: 'hours',
    defaultLimitUnit: 'per_month',
    usageMetricKey: 'collab.voice.hours',
  },
  {
    key: 'collab.meetings',
    name: 'Scheduled Meetings',
    category: 'collab',
    sortOrder: 41,
    meteringType: 'hours',
    defaultLimitUnit: 'per_month',
    usageMetricKey: 'collab.meetings.hours',
  },
  { key: 'collab.meetings.chat', name: 'Meeting Chat', category: 'collab', sortOrder: 42, meteringType: 'boolean' },
  {
    key: 'collab.meetings.recording.local',
    name: 'Meeting Local Recording (host device)',
    category: 'collab',
    sortOrder: 43,
    meteringType: 'boolean',
  },
  {
    key: 'collab.meetings.recording',
    name: 'Meeting Cloud Recording (server archive)',
    category: 'collab',
    sortOrder: 44,
    meteringType: 'boolean',
  },
  { key: 'collab.meetings.attachments', name: 'Meeting File Sharing', category: 'collab', sortOrder: 45, meteringType: 'boolean' },
  { key: 'collab.meetings.whiteboard', name: 'Meeting Whiteboard', category: 'collab', sortOrder: 46, meteringType: 'boolean' },
  { key: 'collab.meetings.livedoc', name: 'Meeting Live Notes', category: 'collab', sortOrder: 47, meteringType: 'boolean' },
  { key: 'collab.meetings.reactions', name: 'Reactions & Raise Hand', category: 'collab', sortOrder: 48, meteringType: 'boolean' },
  { key: 'workspace.notion', name: 'Notion-style Docs', category: 'workspace', sortOrder: 50, meteringType: 'storage_gb' },
  { key: 'security.mfa', name: 'Multi-Factor Auth', category: 'security', sortOrder: 60, meteringType: 'boolean' },
  { key: 'security.sso', name: 'SSO / SAML', category: 'security', sortOrder: 61, meteringType: 'boolean' },
  { key: 'security.audit', name: 'Audit Export', category: 'security', sortOrder: 62, meteringType: 'boolean' },
  {
    key: 'integrations.webhooks',
    name: 'Webhooks & API',
    category: 'integrations',
    sortOrder: 70,
    meteringType: 'count',
    defaultLimitUnit: 'total',
    usageMetricKey: 'integrations.webhooks',
  },
  {
    key: 'integrations.api',
    name: 'Public REST API & API Keys',
    category: 'integrations',
    sortOrder: 71,
    meteringType: 'boolean',
  },
];

const PLANS: Array<{
  slug: string;
  name: string;
  tagline: string;
  maxUsers: number | null;
  maxProjects: number | null;
  trialDays: number;
  isPublic: boolean;
  sortOrder: number;
  features: string[];
  monthly: string;
  annual: string;
}> = [
  {
    slug: 'free',
    name: 'Free',
    tagline: 'For small teams getting started',
    maxUsers: 10,
    maxProjects: 3,
    trialDays: 0,
    isPublic: true,
    sortOrder: 0,
    features: ['core.pm', 'core.chat', 'core.mobile'],
    monthly: '0.00',
    annual: '0.00',
  },
  {
    slug: 'team',
    name: 'Team',
    tagline: 'Attendance & HR built in',
    maxUsers: 100,
    maxProjects: null,
    trialDays: 0,
    isPublic: true,
    sortOrder: 1,
    features: [
      'core.pm', 'core.chat', 'core.mobile',
      'pm.scrum', 'pm.epics',
      'hr.attendance', 'hr.leave', 'hr.shifts', 'hr.disputes',
    ],
    monthly: '8.00',
    annual: '80.00',
  },
  {
    slug: 'business',
    name: 'Business',
    tagline: 'Full productivity monitoring & reporting',
    maxUsers: 500,
    maxProjects: null,
    trialDays: 0,
    isPublic: true,
    sortOrder: 2,
    features: [
      'core.pm', 'core.chat', 'core.mobile',
      'pm.scrum', 'pm.epics',
      'hr.attendance', 'hr.leave', 'hr.shifts', 'hr.disputes',
      'monitor.agent', 'monitor.screenshots',
      'reports.productivity', 'reports.exports',
      'collab.voice', 'collab.meetings',
      'collab.meetings.chat', 'collab.meetings.reactions',
      'collab.meetings.recording.local',
      'workspace.notion',
      'security.mfa',
    ],
    monthly: '16.00',
    annual: '160.00',
  },
  {
    slug: 'enterprise',
    name: 'Enterprise',
    tagline: 'Custom limits, SSO, on-prem option',
    maxUsers: null,
    maxProjects: null,
    trialDays: 30,
    isPublic: false,
    sortOrder: 3,
    features: [
      'core.pm', 'core.chat', 'core.mobile',
      'pm.scrum', 'pm.epics',
      'hr.attendance', 'hr.leave', 'hr.shifts', 'hr.disputes',
      'monitor.agent', 'monitor.screenshots',
      'reports.productivity', 'reports.exports',
      'collab.voice', 'collab.meetings',
      'collab.meetings.chat',
      'collab.meetings.recording.local',
      'collab.meetings.recording',
      'collab.meetings.attachments', 'collab.meetings.whiteboard',
      'collab.meetings.livedoc', 'collab.meetings.reactions',
      'workspace.notion',
      'security.mfa', 'security.sso', 'security.audit',
      'integrations.webhooks', 'integrations.api',
    ],
    monthly: '0.00',
    annual: '0.00',
  },
];

@Injectable()
export class SeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectRepository(Feature)
    private readonly featureRepo: Repository<Feature>,
    @InjectRepository(Plan)
    private readonly planRepo: Repository<Plan>,
    @InjectRepository(PlanFeature)
    private readonly planFeatureRepo: Repository<PlanFeature>,
    @InjectRepository(PlanPricing)
    private readonly planPricingRepo: Repository<PlanPricing>,
  ) {}

  async onApplicationBootstrap() {
    await this.seedFeatures();
    await this.seedPlans();
  }

  private async seedFeatures() {
    for (const f of FEATURES) {
      const existing = await this.featureRepo.findOne({ where: { key: f.key } });
      if (!existing) {
        await this.featureRepo.save(this.featureRepo.create(f as never));
      } else {
        await this.featureRepo.update(existing.id, {
          name: f.name,
          category: f.category,
          sortOrder: f.sortOrder,
          meteringType: f.meteringType as never,
          defaultLimitUnit: f.defaultLimitUnit as never,
          usageMetricKey: f.usageMetricKey ?? null,
        });
      }
    }
    this.logger.log('Features seeded');
  }

  private async seedPlans() {
    for (const p of PLANS) {
      let plan = await this.planRepo.findOne({ where: { slug: p.slug } });
      if (!plan) {
        plan = await this.planRepo.save(
          this.planRepo.create({
            slug: p.slug,
            name: p.name,
            tagline: p.tagline,
            maxUsers: p.maxUsers,
            maxProjects: p.maxProjects,
            trialDays: p.trialDays,
            isPublic: p.isPublic,
            isActive: true,
            sortOrder: p.sortOrder,
          }),
        );
        this.logger.log(`Seeded plan: ${p.slug}`);
      } else if (plan.trialDays !== p.trialDays) {
        await this.planRepo.update(plan.id, { trialDays: p.trialDays });
        plan.trialDays = p.trialDays;
      }

      // Seed pricing (upsert by planId + interval)
      for (const interval of ['monthly', 'annual'] as const) {
        const price = interval === 'monthly' ? p.monthly : p.annual;
        const existing = await this.planPricingRepo.findOne({
          where: { planId: plan.id, interval, currency: 'usd' },
        });
        if (!existing) {
          await this.planPricingRepo.save(
            this.planPricingRepo.create({
              planId: plan.id,
              interval,
              pricePerSeat: price,
              currency: 'usd',
              isActive: true,
            }),
          );
        }
      }

      // Seed features
      for (const featureKey of p.features) {
        const feature = await this.featureRepo.findOne({ where: { key: featureKey } });
        if (!feature) continue;
        const existing = await this.planFeatureRepo.findOne({
          where: { planId: plan.id, featureId: feature.id },
        });
        if (!existing) {
          const limitValue =
            featureKey === 'collab.meetings' && p.slug === 'business'
              ? 50
              : featureKey === 'monitor.screenshots' && p.slug === 'business'
                ? 200
                : null;
          await this.planFeatureRepo.save(
            this.planFeatureRepo.create({
              planId: plan.id,
              featureId: feature.id,
              enabled: true,
              limitValue,
              overagePolicy: 'block',
            }),
          );
        }
      }
    }
    this.logger.log('Plans seeded');
  }
}
