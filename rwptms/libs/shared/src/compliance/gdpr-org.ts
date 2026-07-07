/** Payload for compliance-svc GDPR export/delete fan-out. */
export type GdprOrgPayload = { orgId: string };

export function assertGdprOrgId(payload: { orgId?: string }): string {
  const orgId = payload.orgId?.trim();
  if (!orgId) {
    throw new Error('orgId is required');
  }
  return orgId;
}

export function gdprExportedAt(): string {
  return new Date().toISOString();
}
