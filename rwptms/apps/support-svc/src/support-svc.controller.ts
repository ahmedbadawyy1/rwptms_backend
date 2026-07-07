import { Controller, Inject } from '@nestjs/common';
import { MessagePattern, Payload, ClientProxy, RpcException } from '@nestjs/microservices';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { NATS_PATTERNS, assertNatsInternalCaller } from '@rwptms/shared';
import { SupportTicket, SupportTicketMessage } from './entities';
import { SupportTicketService } from './services/support-ticket.service';

@Controller()
export class SupportSvcController {
  constructor(
    private readonly supportService: SupportTicketService,
    @Inject('EVENT_CLIENT') private readonly eventClient: ClientProxy,
    @InjectRepository(SupportTicket) private readonly ticketRepo: Repository<SupportTicket>,
    @InjectRepository(SupportTicketMessage)
    private readonly messageRepo: Repository<SupportTicketMessage>,
  ) {}

  @MessagePattern(NATS_PATTERNS.SUPPORT.CREATE_TICKET)
  async createTicket(@Payload() payload: Parameters<SupportTicketService['createTicket']>[0]) {
    const ticket = await this.supportService.createTicket(payload);
    this.eventClient.emit('support.ticket_created', {
      orgId: payload.orgId,
      ticketId: ticket.id,
      subject: payload.subject,
    });
    return ticket;
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.LIST_TICKETS)
  listTickets(@Payload() payload: Parameters<SupportTicketService['listTickets']>[0]) {
    return this.supportService.listTickets(payload);
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.GET_TICKET)
  getTicket(@Payload() payload: { ticketId: string; orgId?: string }) {
    return this.supportService.getTicket(payload.ticketId, payload.orgId);
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.ADD_MESSAGE)
  async addMessage(@Payload() payload: Parameters<SupportTicketService['addMessage']>[0]) {
    const msg = await this.supportService.addMessage(payload);
    this.eventClient.emit('support.ticket_replied', {
      ticketId: payload.ticketId,
      authorType: payload.authorType,
    });
    return msg;
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.UPDATE_STATUS)
  async updateStatus(
    @Payload() payload: { ticketId: string; status: string; orgId?: string },
  ) {
    const ticket = await this.supportService.updateStatus(
      payload.ticketId,
      payload.status as never,
      payload.orgId,
    );
    if (payload.status === 'resolved' || payload.status === 'closed') {
      this.eventClient.emit('support.ticket_resolved', { ticketId: payload.ticketId });
    }
    return ticket;
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.ASSIGN_OPERATOR)
  assignOperator(@Payload() payload: { ticketId: string; operatorId: string }) {
    return this.supportService.assignOperator(payload.ticketId, payload.operatorId);
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.EXPORT_ORG_DATA)
  async exportOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const tickets = await this.ticketRepo.find({ where: { orgId } });
    const ticketIds = tickets.map((t) => t.id);
    const messages = ticketIds.length
      ? await this.messageRepo.find({ where: { ticketId: In(ticketIds) } })
      : [];
    return { tickets, messages, exportedAt: new Date().toISOString() };
  }

  @MessagePattern(NATS_PATTERNS.SUPPORT.DELETE_ORG_DATA)
  async deleteOrgData(@Payload() payload: { orgId: string; callerService?: string }) {
    assertNatsInternalCaller(payload.callerService, ['compliance-svc']);
    if (!payload.orgId?.trim()) {
      throw new RpcException({ code: 'VALIDATION_ERROR', message: 'orgId is required' });
    }
    const orgId = payload.orgId;
    const ticketIds = (
      await this.ticketRepo.find({ where: { orgId }, select: ['id'] })
    ).map((t) => t.id);
    if (ticketIds.length > 0) {
      await this.messageRepo.delete({ ticketId: In(ticketIds) });
    }
    const result = await this.ticketRepo.delete({ orgId });
    return {
      deleted: true,
      orgId,
      mode: 'hard_delete',
      ticketsRemoved: result.affected ?? 0,
    };
  }
}
