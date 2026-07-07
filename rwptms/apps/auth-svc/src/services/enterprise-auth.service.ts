import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import { Inject } from '@nestjs/common';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import { NATS_PATTERNS } from '@rwptms/shared';
import { IdpConnection } from '../entities/idp-connection.entity';
import { ScimToken } from '../entities/scim-token.entity';
import { ScimGroup } from '../entities/scim-group.entity';
import { TokenService } from './token.service';
import { EnterpriseSecretService } from './enterprise-secret.service';

@Injectable()
export class EnterpriseAuthService {
  constructor(
    @InjectRepository(IdpConnection)
    private readonly idpRepo: Repository<IdpConnection>,
    @InjectRepository(ScimToken)
    private readonly scimTokenRepo: Repository<ScimToken>,
    @InjectRepository(ScimGroup)
    private readonly scimGroupRepo: Repository<ScimGroup>,
    @Inject('USER_SERVICE') private readonly userClient: ClientProxy,
    private readonly tokenService: TokenService,
    private readonly secrets: EnterpriseSecretService,
  ) {}

  async getIdp(orgId: string) {
    const idp = await this.idpRepo.findOne({ where: { orgId } });
    if (!idp || !idp.enabled) {
      return {
        enabled: false,
        protocol: null,
        message: 'SSO not configured — contact sales to enable Enterprise SSO',
      };
    }
    return {
      enabled: true,
      protocol: idp.protocol,
      issuerUrl: idp.issuerUrl,
      entityId: idp.entityId,
      acsUrl: idp.acsUrl,
      metadataUrl: idp.metadataUrl,
    };
  }

  async upsertIdp(
    orgId: string,
    payload: Partial<{
      protocol: 'oidc' | 'saml';
      enabled: boolean;
      issuerUrl: string;
      clientId: string;
      clientSecret: string;
      metadataUrl: string;
      entityId: string;
      acsUrl: string;
      certificate: string;
      groupMapping: Record<string, string>;
    }>,
  ) {
    let idp = await this.idpRepo.findOne({ where: { orgId } });
    if (!idp) {
      idp = this.idpRepo.create({ orgId, protocol: 'oidc', enabled: false });
    }
    Object.assign(idp, {
      protocol: payload.protocol ?? idp.protocol,
      enabled: payload.enabled ?? idp.enabled,
      issuerUrl: payload.issuerUrl ?? idp.issuerUrl,
      clientId: payload.clientId ?? idp.clientId,
      clientSecretEnc: payload.clientSecret
        ? this.secrets.encrypt(payload.clientSecret)
        : idp.clientSecretEnc,
      metadataUrl: payload.metadataUrl ?? idp.metadataUrl,
      entityId: payload.entityId ?? idp.entityId,
      acsUrl: payload.acsUrl ?? idp.acsUrl,
      certificate: payload.certificate ?? idp.certificate,
      groupMapping: payload.groupMapping ?? idp.groupMapping,
    });
    await this.idpRepo.save(idp);
    return this.getIdp(orgId);
  }

  async initiateSso(orgSlug: string) {
    const org = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.RESOLVE_ORG_BY_SLUG, { slug: orgSlug }),
    ).catch(() => null);
    if (!org?.orgId) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'Organization not found' });
    }
    const idp = await this.idpRepo.findOne({
      where: { orgId: org.orgId, enabled: true },
    });
    if (!idp) {
      throw new RpcException({
        code: 'FEATURE_NOT_AVAILABLE',
        message: 'SSO is not configured for this organization',
      });
    }
    if (idp.protocol === 'saml') {
      return this.initiateSamlSso(org.orgId, idp);
    }
    if (!idp.issuerUrl || !idp.clientId) {
      throw new RpcException({
        code: 'FEATURE_NOT_AVAILABLE',
        message: 'OIDC SSO is not configured for this organization',
      });
    }
    const state = randomBytes(16).toString('hex');
    const redirectUri = `${process.env.PUBLIC_APP_URL ?? 'https://app.taskio.digital'}/v1/auth/sso/callback`;
    const authorizeUrl = new URL(`${idp.issuerUrl.replace(/\/$/, '')}/authorize`);
    authorizeUrl.searchParams.set('client_id', idp.clientId);
    authorizeUrl.searchParams.set('response_type', 'code');
    authorizeUrl.searchParams.set('scope', 'openid profile email');
    authorizeUrl.searchParams.set('redirect_uri', redirectUri);
    authorizeUrl.searchParams.set('state', state);
    return { authorizeUrl: authorizeUrl.toString(), state, orgId: org.orgId };
  }

  async handleSsoCallback(payload: {
    code: string;
    state: string;
    orgId: string;
  }) {
    const idp = await this.idpRepo.findOne({
      where: { orgId: payload.orgId, enabled: true },
    });
    if (!idp || idp.protocol !== 'oidc') {
      throw new RpcException({ code: 'NOT_FOUND', message: 'OIDC SSO not configured' });
    }
    if (!payload.code?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'Authorization code required',
      });
    }

    const redirectUri = `${process.env.PUBLIC_APP_URL ?? 'https://app.taskio.digital'}/v1/auth/sso/callback`;
    const { email, groups, firstName, lastName } = await this.exchangeOidcAndGetIdentity(
      idp,
      payload.code,
      redirectUri,
    );

    return this.completeSsoLogin(payload.orgId, idp, {
      email,
      groups,
      firstName,
      lastName,
    });
  }

  async initiateSamlSso(orgId: string, idp?: IdpConnection) {
    const connection =
      idp ??
      (await this.idpRepo.findOne({ where: { orgId, enabled: true, protocol: 'saml' } }));
    if (!connection?.issuerUrl || !connection.certificate) {
      throw new RpcException({
        code: 'FEATURE_NOT_AVAILABLE',
        message: 'SAML SSO is not configured for this organization',
      });
    }
    const state = randomBytes(16).toString('hex');
    const saml = this.buildSamlClient(connection);
    const authorizeUrl = await saml.getAuthorizeUrlAsync(state, undefined, {});
    return { authorizeUrl, state, orgId, protocol: 'saml' as const };
  }

  async handleSamlAcs(payload: {
    orgId: string;
    samlResponse: string;
    relayState?: string;
  }) {
    const idp = await this.idpRepo.findOne({
      where: { orgId: payload.orgId, enabled: true, protocol: 'saml' },
    });
    if (!idp) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'SAML SSO not configured' });
    }
    if (!payload.samlResponse?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'SAMLResponse required',
      });
    }
    const saml = this.buildSamlClient(idp);
    const samlBody: Record<string, string> = {
      SAMLResponse: payload.samlResponse,
    };
    if (payload.relayState) {
      samlBody.RelayState = payload.relayState;
    }
    const { profile } = await saml.validatePostResponseAsync(samlBody);
    const email = this.extractSamlEmail(profile);
    const groups = this.extractSamlGroups(profile);
    const firstName =
      (profile?.givenName as string | undefined) ??
      (profile?.firstName as string | undefined);
    const lastName =
      (profile?.surname as string | undefined) ??
      (profile?.lastName as string | undefined);
    return this.completeSsoLogin(payload.orgId, idp, {
      email,
      groups,
      firstName,
      lastName,
    });
  }

  private buildSamlClient(idp: IdpConnection) {
    const { SAML } = require('@node-saml/node-saml') as typeof import('@node-saml/node-saml');
    const publicAppUrl = process.env.PUBLIC_APP_URL ?? 'https://app.taskio.digital';
    return new SAML({
      issuer: idp.entityId ?? 'taskio-workspace',
      callbackUrl:
        idp.acsUrl ?? `${publicAppUrl.replace(/\/$/, '')}/v1/auth/sso/saml/acs`,
      idpCert: idp.certificate!,
      entryPoint: idp.issuerUrl!,
      wantAssertionsSigned: true,
      identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    });
  }

  private extractSamlEmail(profile: Record<string, unknown> | null | undefined): string {
    const raw =
      (profile?.email as string | undefined) ??
      (profile?.nameID as string | undefined) ??
      (profile?.mail as string | undefined);
    if (!raw?.trim()) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'SAML assertion missing email',
      });
    }
    return raw.toLowerCase().trim();
  }

  private extractSamlGroups(profile: Record<string, unknown> | null | undefined): string[] {
    const memberOf = profile?.memberOf ?? profile?.groups;
    if (Array.isArray(memberOf)) {
      return memberOf.map((g) => String(g));
    }
    if (typeof memberOf === 'string') return [memberOf];
    return [];
  }

  private async completeSsoLogin(
    orgId: string,
    idp: IdpConnection,
    identity: {
      email: string;
      groups?: string[];
      firstName?: string;
      lastName?: string;
    },
  ) {
    const mappedRole = this.mapGroupsToRole(idp.groupMapping, identity.groups);
    let member = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.RESOLVE_MEMBER_BY_EMAIL, {
        orgId,
        email: identity.email,
      }),
    ).catch(() => null);

    if (!member?.userId) {
      member = await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.PROVISION_SSO_USER, {
          orgId,
          email: identity.email,
          firstName: identity.firstName,
          lastName: identity.lastName,
          role: mappedRole ?? 'employee',
        }),
      );
    }

    return this.tokenService.generateTokenPair(
      member.userId,
      orgId,
      (mappedRole ?? member.role) as import('@rwptms/shared').UserRole,
    );
  }

  private mapGroupsToRole(
    groupMapping: Record<string, string> | null | undefined,
    idpGroups?: string[],
  ): string | null {
    if (!groupMapping || !idpGroups?.length) return null;
    for (const group of idpGroups) {
      const mapped = groupMapping[group];
      if (mapped) return mapped;
    }
    return null;
  }

  private async exchangeOidcAndGetIdentity(
    idp: IdpConnection,
    code: string,
    redirectUri: string,
  ): Promise<{ email: string; groups?: string[]; firstName?: string; lastName?: string }> {
    if (!idp.clientId || !idp.clientSecretEnc || !idp.issuerUrl) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'IdP client credentials incomplete',
      });
    }
    const clientSecret = this.secrets.decrypt(idp.clientSecretEnc);
    const tokenBase = idp.issuerUrl.replace(/\/authorize\/?$/, '').replace(/\/$/, '');
    const tokenUrl = `${tokenBase}/oauth/token`;

    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: idp.clientId,
      client_secret: clientSecret,
    });

    const tokenRes = await fetch(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!tokenRes.ok) {
      throw new RpcException({
        code: 'UNAUTHORIZED',
        message: 'OIDC token exchange failed',
      });
    }
    const tokens = (await tokenRes.json()) as {
      access_token?: string;
      id_token?: string;
    };

    if (tokens.access_token) {
      const userinfoUrl = `${tokenBase}/oauth/userinfo`;
      const uiRes = await fetch(userinfoUrl, {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      });
      if (uiRes.ok) {
        const profile = (await uiRes.json()) as {
          email?: string;
          groups?: string[];
          given_name?: string;
          family_name?: string;
        };
        if (profile.email) {
          return {
            email: profile.email.toLowerCase().trim(),
            groups: profile.groups,
            firstName: profile.given_name,
            lastName: profile.family_name,
          };
        }
      }
    }

    if (tokens.id_token) {
      const parts = tokens.id_token.split('.');
      if (parts.length >= 2) {
        const claims = JSON.parse(
          Buffer.from(parts[1], 'base64url').toString('utf8'),
        ) as {
          email?: string;
          groups?: string[];
          given_name?: string;
          family_name?: string;
        };
        if (claims.email) {
          return {
            email: claims.email.toLowerCase().trim(),
            groups: claims.groups,
            firstName: claims.given_name,
            lastName: claims.family_name,
          };
        }
      }
    }

    throw new RpcException({
      code: 'VALIDATION_ERROR',
      message: 'OIDC response missing email claim',
    });
  }

  async validateScimToken(token: string) {
    const hash = createHash('sha256').update(token).digest('hex');
    const prefix = token.slice(0, 8);
    const row = await this.scimTokenRepo.findOne({
      where: { tokenHash: hash, tokenPrefix: prefix, active: true },
    });
    if (!row) return null;
    return { orgId: row.orgId };
  }

  async listScimUsers(orgId: string, startIndex: number, count: number) {
    const result = await firstValueFrom(
      this.userClient.send(NATS_PATTERNS.USER.LIST_USERS, {
        orgId,
        userId: 'scim',
        page: Math.max(1, startIndex),
        limit: Math.min(100, count),
      }),
    ).catch(() => ({ data: [], total: 0 }));
    const resources = (result.data ?? []).map(
      (u: {
        id: string;
        email: string;
        firstName?: string;
        lastName?: string;
        status?: string;
      }) => ({
        schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
        id: u.id,
        userName: u.email,
        name: { givenName: u.firstName, familyName: u.lastName },
        emails: [{ value: u.email, primary: true }],
        active: u.status === 'active',
      }),
    );
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: result.total ?? resources.length,
      startIndex,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  }

  async upsertScimUser(
    orgId: string,
    scimUser: Record<string, unknown>,
    mode: 'create' | 'update',
  ) {
    const email =
      (scimUser.userName as string) ??
      ((scimUser.emails as { value: string }[])?.[0]?.value as string);
    if (!email) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'SCIM userName required' });
    }
    const active = scimUser.active !== false;
    if (mode === 'create') {
      await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.INVITE_USER, {
          orgId,
          userId: 'scim',
          email,
          role: 'member',
          firstName: (scimUser.name as { givenName?: string })?.givenName,
          lastName: (scimUser.name as { familyName?: string })?.familyName,
        }),
      );
    } else if (!active) {
      await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.DEACTIVATE_USER, {
          orgId,
          userId: 'scim',
          targetUserId: scimUser.id as string,
        }),
      );
    }
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:User'],
      id: (scimUser.id as string) ?? createHash('sha1').update(email).digest('hex').slice(0, 36),
      userName: email,
      active,
    };
  }

  /** Platform operator: mint org SCIM bearer (store hash only). */
  async mintScimToken(orgId: string): Promise<{ token: string; prefix: string }> {
    const raw = `scim_${randomBytes(24).toString('hex')}`;
    const tokenHash = createHash('sha256').update(raw).digest('hex');
    const tokenPrefix = raw.slice(0, 8);
    await this.scimTokenRepo.save(
      this.scimTokenRepo.create({ orgId, tokenHash, tokenPrefix, active: true }),
    );
    return { token: raw, prefix: tokenPrefix };
  }

  async listScimGroups(orgId: string, startIndex: number, count: number) {
    const [groups, total] = await this.scimGroupRepo.findAndCount({
      where: { orgId },
      skip: Math.max(0, startIndex - 1),
      take: Math.min(100, count),
      order: { displayName: 'ASC' },
    });
    const resources = groups.map((g) => this.toScimGroupResource(g));
    return {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:ListResponse'],
      totalResults: total,
      startIndex,
      itemsPerPage: resources.length,
      Resources: resources,
    };
  }

  async upsertScimGroup(
    orgId: string,
    scimGroup: Record<string, unknown>,
    mode: 'create' | 'update',
  ) {
    const displayName =
      (scimGroup.displayName as string) ?? (scimGroup.id as string) ?? '';
    if (!displayName.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'SCIM displayName required' });
    }
    let group =
      mode === 'update' && scimGroup.id
        ? await this.scimGroupRepo.findOne({ where: { id: scimGroup.id as string, orgId } })
        : await this.scimGroupRepo.findOne({ where: { orgId, displayName } });
    if (!group) {
      group = this.scimGroupRepo.create({ orgId, displayName });
    }
    group.displayName = displayName;
    group.externalId = (scimGroup.externalId as string) ?? group.externalId;
    group.mappedRole = this.extractScimGroupRole(scimGroup) ?? group.mappedRole;
    group.memberUserIds = await this.resolveScimMemberIds(orgId, scimGroup);
    const saved = await this.scimGroupRepo.save(group);
    await this.applyGroupRoleToMembers(orgId, saved);
    return this.toScimGroupResource(saved);
  }

  async patchScimGroup(
    orgId: string,
    groupId: string,
    operations: Array<{ op: string; path?: string; value?: unknown }>,
  ) {
    const group = await this.scimGroupRepo.findOne({ where: { id: groupId, orgId } });
    if (!group) {
      throw new RpcException({ code: 'NOT_FOUND', message: 'SCIM group not found' });
    }
    for (const op of operations) {
      const path = (op.path ?? '').toLowerCase();
      if (op.op === 'replace' && path === 'displayname') {
        group.displayName = String(op.value ?? group.displayName);
      }
      if (op.op === 'replace' && path === 'members') {
        group.memberUserIds = await this.resolveScimMemberIds(orgId, {
          members: op.value,
        });
      }
      if (op.op === 'add' && path.startsWith('members')) {
        const added = await this.resolveScimMemberIds(orgId, { members: op.value });
        group.memberUserIds = [...new Set([...group.memberUserIds, ...added])];
      }
      if (op.op === 'remove' && path.startsWith('members')) {
        const match = path.match(/value\s+eq\s+"([^"]+)"/i);
        if (match?.[1]) {
          group.memberUserIds = group.memberUserIds.filter((id) => id !== match[1]);
        }
      }
    }
    const saved = await this.scimGroupRepo.save(group);
    await this.applyGroupRoleToMembers(orgId, saved);
    return this.toScimGroupResource(saved);
  }

  private toScimGroupResource(group: ScimGroup) {
    return {
      schemas: ['urn:ietf:params:scim:schemas:core:2.0:Group'],
      id: group.id,
      displayName: group.displayName,
      externalId: group.externalId,
      members: group.memberUserIds.map((value) => ({ value, display: value })),
    };
  }

  private extractScimGroupRole(scimGroup: Record<string, unknown>): string | null {
    const ext = scimGroup['urn:ietf:params:scim:schemas:extension:enterprise:2.0:Group'] as
      | { mappedRole?: string }
      | undefined;
    return ext?.mappedRole ?? (scimGroup.mappedRole as string | undefined) ?? null;
  }

  private async resolveScimMemberIds(
    orgId: string,
    scimGroup: Record<string, unknown>,
  ): Promise<string[]> {
    const members = scimGroup.members as Array<{ value: string }> | undefined;
    if (!members?.length) return [];
    const ids: string[] = [];
    for (const m of members) {
      if (m.value) ids.push(m.value);
    }
    return [...new Set(ids)];
  }

  private async applyGroupRoleToMembers(orgId: string, group: ScimGroup): Promise<void> {
    if (!group.mappedRole || group.memberUserIds.length === 0) return;
    for (const userId of group.memberUserIds) {
      await firstValueFrom(
        this.userClient.send(NATS_PATTERNS.USER.UPDATE_USER, {
          orgId,
          userId: 'scim',
          id: userId,
          role: group.mappedRole,
        }),
      ).catch(() => null);
    }
  }

  constantTimeEqual(a: string, b: string): boolean {
    const ba = Buffer.from(a);
    const bb = Buffer.from(b);
    if (ba.length !== bb.length) return false;
    return timingSafeEqual(ba, bb);
  }
}
