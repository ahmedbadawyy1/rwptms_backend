import { Test, TestingModule } from '@nestjs/testing';
import { ReportSvcController } from './report-svc.controller';
import { ReportSvcService } from './report-svc.service';

describe('ReportSvcController', () => {
  let reportSvcController: ReportSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [ReportSvcController],
      providers: [ReportSvcService],
    }).compile();

    reportSvcController = app.get<ReportSvcController>(ReportSvcController);
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(reportSvcController.getHello()).toBe('Hello World!');
    });
  });
});
