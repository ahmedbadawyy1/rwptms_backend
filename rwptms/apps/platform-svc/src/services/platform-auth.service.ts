import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import * as bcrypt from 'bcrypt';
import { RpcException } from '@nestjs/microservices';
import {
  PlatformOperator,
  PlatformOperatorStatus,
  PlatformOperatorRole,
} from '../entities';
import { PlatformTokenService, PlatformTokenPair } from './platform-token.service';

const MAX_FAILED_ATTEMPTS = 5;
const LOCK_DURATION_MS = 15 * 60 * 1000;

@Injectable()
export class PlatformAuthService {
  constructor(
    @InjectRepository(PlatformOperator)
    private readonly operatorRepo: Repository<PlatformOperator>,
    private readonly tokenService: PlatformTokenService,
  ) {}

  async login(
    email: string,
    password: string,
    ipAddress?: string,
    userAgent?: string,
  ): Promise<PlatformTokenPair & { operatorId: string; role: PlatformOperatorRole }> {
    const operator = await this.operatorRepo.findOne({
      where: { email: email.toLowerCase().trim() },
    });

    if (!operator) {
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid credentials' });
    }

    if (operator.status === PlatformOperatorStatus.SUSPENDED) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Account suspended' });
    }

    if (operator.lockedUntil && operator.lockedUntil > new Date()) {
      throw new RpcException({
        code: 'FORBIDDEN',
        message: 'Account temporarily locked due to failed login attempts',
      });
    }

    const valid = await bcrypt.compare(password, operator.passwordHash);
    if (!valid) {
      const attempts = operator.failedLoginAttempts + 1;
      const update: Partial<PlatformOperator> = { failedLoginAttempts: attempts };
      if (attempts >= MAX_FAILED_ATTEMPTS) {
        update.lockedUntil = new Date(Date.now() + LOCK_DURATION_MS);
      }
      await this.operatorRepo.update({ id: operator.id }, update);
      throw new RpcException({ code: 'UNAUTHORIZED', message: 'Invalid credentials' });
    }

    // Reset failed attempts on success
    await this.operatorRepo.update(
      { id: operator.id },
      { failedLoginAttempts: 0, lockedUntil: null, lastLoginAt: new Date() },
    );

    const tokens = await this.tokenService.generateTokenPair(
      operator.id,
      operator.role,
      ipAddress,
      userAgent,
    );

    return { ...tokens, operatorId: operator.id, role: operator.role };
  }

  async createOperator(dto: {
    email: string;
    password: string;
    firstName: string;
    lastName: string;
    role: PlatformOperatorRole;
  }): Promise<PlatformOperator> {
    const existing = await this.operatorRepo.findOne({
      where: { email: dto.email.toLowerCase().trim() },
    });
    if (existing) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'Email already registered' });
    }

    const passwordHash = await bcrypt.hash(dto.password, 12);
    const operator = this.operatorRepo.create({
      email: dto.email.toLowerCase().trim(),
      passwordHash,
      firstName: dto.firstName.trim(),
      lastName: dto.lastName.trim(),
      role: dto.role,
      status: PlatformOperatorStatus.ACTIVE,
    });
    return this.operatorRepo.save(operator);
  }

  async getOperator(operatorId: string): Promise<PlatformOperator> {
    const op = await this.operatorRepo.findOne({ where: { id: operatorId } });
    if (!op) throw new RpcException({ code: 'NOT_FOUND', message: 'Operator not found' });
    return op;
  }

  async listOperators(): Promise<PlatformOperator[]> {
    return this.operatorRepo.find({ order: { createdAt: 'ASC' } });
  }

  async updateOperatorStatus(
    operatorId: string,
    status: PlatformOperatorStatus,
  ): Promise<PlatformOperator> {
    await this.operatorRepo.update({ id: operatorId }, { status });
    return this.getOperator(operatorId);
  }
}
