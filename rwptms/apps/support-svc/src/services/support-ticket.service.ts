import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { RpcException } from '@nestjs/microservices';
import { Repository } from 'typeorm';
import { SupportTicket, SupportTicketMessage } from '../entities';
import type { SupportTicketStatus } from '../entities/support-ticket.entity';

@Injectable()
export class SupportTicketService {
  constructor(
    @InjectRepository(SupportTicket)
    private readonly ticketRepo: Repository<SupportTicket>,
    @InjectRepository(SupportTicketMessage)
    private readonly messageRepo: Repository<SupportTicketMessage>,
  ) {}

  async createTicket(dto: {
    orgId: string;
    submitterUserId: string;
    subject: string;
    body: string;
    category?: string;
    priority?: string;
  }) {
    const ticket = await this.ticketRepo.save(
      this.ticketRepo.create({
        orgId: dto.orgId,
        submitterUserId: dto.submitterUserId,
        subject: dto.subject.trim(),
        category: (dto.category as never) ?? 'other',
        priority: (dto.priority as never) ?? 'normal',
        status: 'open',
      }),
    );
    await this.messageRepo.save(
      this.messageRepo.create({
        ticketId: ticket.id,
        authorType: 'customer',
        authorId: dto.submitterUserId,
        body: dto.body.trim(),
      }),
    );
    return this.getTicket(ticket.id, dto.orgId);
  }

  async listTickets(filters: {
    orgId?: string;
    status?: string;
    page?: number;
    limit?: number;
  }) {
    const page = filters.page ?? 1;
    const limit = filters.limit ?? 50;
    const qb = this.ticketRepo.createQueryBuilder('t').orderBy('t.created_at', 'DESC');
    if (filters.orgId) qb.andWhere('t.org_id = :orgId', { orgId: filters.orgId });
    if (filters.status) qb.andWhere('t.status = :status', { status: filters.status });
    const [items, total] = await qb.skip((page - 1) * limit).take(limit).getManyAndCount();
    return { items, total, page, limit };
  }

  async getTicket(ticketId: string, orgId?: string) {
    const ticket = await this.ticketRepo.findOne({ where: { id: ticketId } });
    if (!ticket) throw new RpcException({ code: 'NOT_FOUND', message: 'Ticket not found' });
    if (orgId && ticket.orgId !== orgId) {
      throw new RpcException({ code: 'FORBIDDEN', message: 'Ticket not in this org' });
    }
    const messages = await this.messageRepo.find({
      where: { ticketId },
      order: { createdAt: 'ASC' },
    });
    return { ...ticket, messages };
  }

  async addMessage(dto: {
    ticketId: string;
    authorType: 'customer' | 'operator';
    authorId: string;
    body: string;
    orgId?: string;
  }) {
    await this.getTicket(dto.ticketId, dto.orgId);
    const msg = await this.messageRepo.save(
      this.messageRepo.create({
        ticketId: dto.ticketId,
        authorType: dto.authorType,
        authorId: dto.authorId,
        body: dto.body.trim(),
      }),
    );
    return msg;
  }

  async updateStatus(ticketId: string, status: SupportTicketStatus, orgId?: string) {
    const ticket = await this.getTicket(ticketId, orgId);
    await this.ticketRepo.update(ticket.id, {
      status,
      resolvedAt: status === 'resolved' || status === 'closed' ? new Date() : null,
    });
    return this.getTicket(ticketId, orgId);
  }

  async assignOperator(ticketId: string, operatorId: string) {
    await this.ticketRepo.update(ticketId, {
      assignedOperatorId: operatorId,
      status: 'in_progress',
    });
    return this.getTicket(ticketId);
  }
}
