import { Test, TestingModule } from '@nestjs/testing';
import { AdminSvcController } from './admin-svc.controller';
import { AdminSvcService } from './admin-svc.service';

describe('AdminSvcController', () => {
  let adminSvcController: AdminSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AdminSvcController],
      providers: [AdminSvcService],
    }).compile();

    adminSvcController = app.get<AdminSvcController>(AdminSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(adminSvcController.getHello()).toBe('Hello World!');
    });
  });
});
