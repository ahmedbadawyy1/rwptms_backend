import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { RpcException } from '@nestjs/microservices';
import type { TaskioIdentityProvider } from '../constants/meeting.enums';
import { TaskioIdentity } from '../entities';

export interface UpsertIdentityInput {
  provider: TaskioIdentityProvider;
  providerSubject: string;
  email?: string | null;
  displayName?: string | null;
  avatarUrl?: string | null;
  workspaceUserId?: string | null;
}

@Injectable()
export class TaskioIdentityService {
  constructor(
    @InjectRepository(TaskioIdentity)
    private readonly repo: Repository<TaskioIdentity>,
  ) {}

  async findByProviderSubject(
    provider: TaskioIdentityProvider,
    providerSubject: string,
  ): Promise<TaskioIdentity | null> {
    return this.repo.findOne({
      where: { provider, providerSubject },
    });
  }

  async findById(id: string): Promise<TaskioIdentity | null> {
    return this.repo.findOne({ where: { id } });
  }

  async getByIdOrThrow(id: string): Promise<TaskioIdentity> {
    const row = await this.findById(id);
    if (!row) {
      throw new RpcException({
        code: 'NOT_FOUND',
        message: 'Taskio identity not found',
      });
    }
    return row;
  }

  async upsert(input: UpsertIdentityInput): Promise<TaskioIdentity> {
    const subject = input.providerSubject.trim();
    if (!subject) {
      throw new RpcException({
        code: 'VALIDATION_ERROR',
        message: 'providerSubject is required',
      });
    }
    let row = await this.findByProviderSubject(input.provider, subject);
    if (!row) {
      row = this.repo.create({
        provider: input.provider,
        providerSubject: subject,
        email: input.email?.trim() || null,
        displayName: input.displayName?.trim() || null,
        avatarUrl: input.avatarUrl?.trim() || null,
        workspaceUserId: input.workspaceUserId ?? null,
      });
    } else {
      if (input.email != null) row.email = input.email.trim() || null;
      if (input.displayName != null) {
        row.displayName = input.displayName.trim() || null;
      }
      if (input.avatarUrl != null) row.avatarUrl = input.avatarUrl.trim() || null;
      if (input.workspaceUserId != null) {
        row.workspaceUserId = input.workspaceUserId;
      }
    }
    return this.repo.save(row);
  }

  async ensureLocalForWorkspaceUser(input: {
    workspaceUserId: string;
    email?: string | null;
    displayName?: string | null;
    avatarUrl?: string | null;
  }): Promise<TaskioIdentity> {
    return this.upsert({
      provider: 'LOCAL',
      providerSubject: input.workspaceUserId,
      email: input.email,
      displayName: input.displayName,
      avatarUrl: input.avatarUrl,
      workspaceUserId: input.workspaceUserId,
    });
  }

  serialize(identity: TaskioIdentity): Record<string, unknown> {
    return {
      id: identity.id,
      provider: identity.provider,
      email: identity.email,
      displayName: identity.displayName,
      avatarUrl: identity.avatarUrl,
      workspaceUserId: identity.workspaceUserId,
      hasWorkspaceLink: identity.workspaceUserId != null,
    };
  }
}
