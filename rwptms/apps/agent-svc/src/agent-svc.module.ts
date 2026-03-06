import { Module } from '@nestjs/common';
import { AgentSvcController } from './agent-svc.controller';
import { AgentSvcService } from './agent-svc.service';

@Module({
  imports: [],
  controllers: [AgentSvcController],
  providers: [AgentSvcService],
})
export class AgentSvcModule {}
