import type { Organization } from '../entities/organization.entity';

export function workspaceUrlFromOrg(org: Pick<Organization, 'slug' | 'customDomain'>): string {
  if (org.customDomain?.trim()) {
    return `https://${org.customDomain.trim()}`;
  }
  const root = process.env.ROOT_DOMAIN ?? 'taskio.digital';
  return `https://${org.slug}.${root}`;
}
