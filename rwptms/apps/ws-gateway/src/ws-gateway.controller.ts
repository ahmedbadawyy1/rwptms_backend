import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { WsGatewayService } from './ws-gateway.service';

@ApiTags('WS Gateway')
@Controller()
export class WsGatewayController {
  constructor(private readonly wsGatewayService: WsGatewayService) {}

  @Get()
  @ApiOperation({ summary: 'WS gateway health check' })
  @ApiResponse({ status: 200, description: 'Gateway is reachable' })
  getHello(): string {
    return this.wsGatewayService.getHello();
  }
}
