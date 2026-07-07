import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import { NATS_PATTERNS, PlatformRoles, PlatformRolesGuard, PlatformOperatorRole } from '@rwptms/shared';
import { PlatformAuthGuard } from '../../auth/platform-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  PlatformAddSupportMessageDto,
  PlatformAssignTicketDto,
  PlatformSupportListQueryDto,
  PlatformUpdateTicketStatusDto,
} from './dto/platform-saas.dto';
import {
  SupportMessageResponseDto,
  SupportTicketListResponseDto,
  SupportTicketResponseDto,
} from '../support/dto/support.dto';

@ApiTags('Platform Support')
@ApiExtraModels(
  SupportTicketListResponseDto,
  SupportTicketResponseDto,
  SupportMessageResponseDto,
)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'platform/support', version: '1' })
@UseGuards(PlatformAuthGuard, PlatformRolesGuard)
@PlatformRoles(PlatformOperatorRole.PLATFORM_ADMIN, PlatformOperatorRole.PLATFORM_SUPPORT)
@ApiBearerAuth('platform-access-token')
export class PlatformSupportController {
  constructor(@Inject('SUPPORT_SERVICE') private readonly supportClient: ClientProxy) {}

  @Get('tickets')
  @ApiOperation({
    summary: 'List support tickets (platform queue)',
    description:
      'Cross-tenant support queue for Taskio platform operators. ' +
      'Filter by status and paginate. Requires platform JWT from `POST /v1/platform/auth/login`.',
  })
  @ApiQuery({ name: 'status', required: false, enum: ['open', 'in_progress', 'waiting_customer', 'resolved', 'closed'] })
  @ApiQuery({ name: 'page', required: false, type: Number, example: 1 })
  @ApiQuery({ name: 'limit', required: false, type: Number, example: 50 })
  @ApiOkResponse({
    description: 'Paginated tickets across all organizations.',
    type: SupportTicketListResponseDto,
  })
  async listTickets(
    @Query() query: PlatformSupportListQueryDto,
    @Req() req?: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.LIST_TICKETS, {
        status: query.status,
        page: query.page ?? 1,
        limit: query.limit ?? 50,
      }),
    );
    return wrapResponse(data, undefined, req?.requestId);
  }

  @Get('tickets/:id')
  @ApiOperation({
    summary: 'Get ticket details (platform)',
    description: 'Returns any ticket by ID, including org context and full message thread.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiOkResponse({
    description: 'Ticket with messages.',
    type: SupportTicketResponseDto,
  })
  async getTicket(@Param('id') id: string, @Req() req: { requestId?: string }) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.GET_TICKET, { ticketId: id }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('tickets/:id/messages')
  @ApiOperation({
    summary: 'Reply to a ticket as platform operator',
    description:
      'Posts an operator message visible to the customer org. ' +
      'Typically moves ticket to `waiting_customer` status.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiBody({ type: PlatformAddSupportMessageDto })
  @ApiCreatedResponse({
    description: 'Operator message created.',
    type: SupportMessageResponseDto,
  })
  async addMessage(
    @Param('id') id: string,
    @Body() body: PlatformAddSupportMessageDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.ADD_MESSAGE, {
        ticketId: id,
        authorType: 'operator',
        authorId: body.operatorId,
        body: body.body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('tickets/:id/status')
  @ApiOperation({
    summary: 'Update ticket status',
    description:
      'Transitions ticket through workflow states: open → in_progress → waiting_customer → resolved → closed.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiBody({ type: PlatformUpdateTicketStatusDto })
  @ApiOkResponse({
    description: 'Updated ticket.',
    type: SupportTicketResponseDto,
  })
  async updateStatus(
    @Param('id') id: string,
    @Body() body: PlatformUpdateTicketStatusDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.UPDATE_STATUS, {
        ticketId: id,
        status: body.status,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Patch('tickets/:id/assign')
  @ApiOperation({
    summary: 'Assign ticket to a platform operator',
    description: 'Sets `assignedOperatorId` for workload routing in the support queue.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiBody({ type: PlatformAssignTicketDto })
  @ApiOkResponse({
    description: 'Ticket with updated assignment.',
    type: SupportTicketResponseDto,
  })
  async assign(
    @Param('id') id: string,
    @Body() body: PlatformAssignTicketDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.ASSIGN_OPERATOR, {
        ticketId: id,
        operatorId: body.operatorId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
