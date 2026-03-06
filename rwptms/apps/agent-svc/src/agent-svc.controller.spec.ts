import { Test, TestingModule } from '@nestjs/testing';
import { AgentSvcController } from './agent-svc.controller';
import { AgentSvcService } from './agent-svc.service';

describe('AgentSvcController', () => {
  let agentSvcController: AgentSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AgentSvcController],
      providers: [AgentSvcService],
    }).compile();

    agentSvcController = app.get<AgentSvcController>(AgentSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(agentSvcController.getHello()).toBe('Hello World!');
    });
  });
});
