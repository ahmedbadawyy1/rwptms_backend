import { Controller, Get } from '@nestjs/common';
import { AgentSvcService } from './agent-svc.service';

@Controller()
export class AgentSvcController {
  constructor(private readonly agentSvcService: AgentSvcService) {}

  @Get()
  getHello(): string {
    return this.agentSvcService.getHello();
  }
}
