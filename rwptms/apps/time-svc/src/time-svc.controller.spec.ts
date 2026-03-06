import { Test, TestingModule } from '@nestjs/testing';
import { TimeSvcController } from './time-svc.controller';
import { TimeSvcService } from './time-svc.service';

describe('TimeSvcController', () => {
  let timeSvcController: TimeSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [TimeSvcController],
      providers: [TimeSvcService],
    }).compile();

    timeSvcController = app.get<TimeSvcController>(TimeSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(timeSvcController.getHello()).toBe('Hello World!');
    });
  });
});
