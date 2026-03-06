import { Test, TestingModule } from '@nestjs/testing';
import { NotifSvcController } from './notif-svc.controller';
import { NotifSvcService } from './notif-svc.service';

describe('NotifSvcController', () => {
  let notifSvcController: NotifSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [NotifSvcController],
      providers: [NotifSvcService],
    }).compile();

    notifSvcController = app.get<NotifSvcController>(NotifSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(notifSvcController.getHello()).toBe('Hello World!');
    });
  });
});
