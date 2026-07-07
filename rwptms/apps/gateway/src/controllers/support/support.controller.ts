import {
  Body,
  Controller,
  Get,
  Inject,
  Param,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { ClientProxy } from '@nestjs/microservices';
import { firstValueFrom } from 'rxjs';
import {
  CurrentUser,
  NATS_PATTERNS,
  Roles,
  RolesGuard,
  UserRole,
} from '@rwptms/shared';
import type { IAuthUser } from '@rwptms/shared';
import { JwtAuthGuard } from '../../auth/jwt-auth.guard';
import { wrapResponse } from '../../common/helpers/response.helper';
import { ApiErrorEnvelopeDto } from '../../common/dto/api-envelope.dto';
import {
  AddSupportMessageDto,
  CreateSupportTicketDto,
  SupportMessageResponseDto,
  SupportTicketListResponseDto,
  SupportTicketResponseDto,
} from './dto/support.dto';

@ApiTags('Support')
@ApiExtraModels(
  SupportTicketResponseDto,
  SupportTicketListResponseDto,
  SupportMessageResponseDto,
)
@ApiUnauthorizedResponse({ type: ApiErrorEnvelopeDto })
@ApiForbiddenResponse({ type: ApiErrorEnvelopeDto })
@ApiNotFoundResponse({ type: ApiErrorEnvelopeDto })
@Controller({ path: 'support', version: '1' })
export class SupportController {
  constructor(@Inject('SUPPORT_SERVICE') private readonly supportClient: ClientProxy) {}

  @Post('tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Create a support ticket',
    description:
      'Opens a new support request for the authenticated organization. ' +
      'The initial `body` is stored as the first message. Org admins only. ' +
      'Platform operators respond via the Platform Support queue (`GET /v1/platform/support/tickets`).',
  })
  @ApiBody({ type: CreateSupportTicketDto })
  @ApiCreatedResponse({
    description: 'Created ticket with initial message.',
    type: SupportTicketResponseDto,
  })
  async createTicket(
    @CurrentUser() user: IAuthUser,
    @Body() body: CreateSupportTicketDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.CREATE_TICKET, {
        orgId: user.orgId,
        submitterUserId: user.userId,
        ...body,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('tickets')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER, UserRole.EMPLOYEE)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'List support tickets for the org',
    description:
      'Returns all support tickets belonging to the authenticated organization. ' +
      'Visible to all org members; only org admins can create tickets or post replies.',
  })
  @ApiOkResponse({
    description: 'Paginated ticket list for the org.',
    type: SupportTicketListResponseDto,
  })
  async listTickets(
    @CurrentUser() user: IAuthUser,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.LIST_TICKETS, { orgId: user.orgId }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Get('tickets/:id')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN, UserRole.MANAGER, UserRole.EMPLOYEE)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get ticket details and message thread',
    description:
      'Returns a single ticket including the full message history. ' +
      'Ticket must belong to the caller’s organization.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiOkResponse({
    description: 'Ticket with messages.',
    type: SupportTicketResponseDto,
  })
  async getTicket(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.GET_TICKET, {
        ticketId: id,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }

  @Post('tickets/:id/messages')
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles(UserRole.ORG_ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Add a customer reply to a ticket',
    description:
      'Posts a follow-up message from the org admin on an existing ticket. ' +
      'Reopens or updates ticket status depending on current workflow.',
  })
  @ApiParam({ name: 'id', description: 'Support ticket UUID' })
  @ApiBody({ type: AddSupportMessageDto })
  @ApiCreatedResponse({
    description: 'Created message.',
    type: SupportMessageResponseDto,
  })
  async addMessage(
    @CurrentUser() user: IAuthUser,
    @Param('id') id: string,
    @Body() body: AddSupportMessageDto,
    @Req() req: { requestId?: string },
  ) {
    const data = await firstValueFrom(
      this.supportClient.send(NATS_PATTERNS.SUPPORT.ADD_MESSAGE, {
        ticketId: id,
        authorType: 'customer',
        authorId: user.userId,
        body: body.body,
        orgId: user.orgId,
      }),
    );
    return wrapResponse(data, undefined, req.requestId);
  }
}
