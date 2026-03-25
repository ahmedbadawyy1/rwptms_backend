import { Test, TestingModule } from '@nestjs/testing';
import { ScreenshotSvcController } from './screenshot-svc.controller';
import { ScreenshotSvcService } from './screenshot-svc.service';

describe('ScreenshotSvcController', () => {
  let screenshotSvcController: ScreenshotSvcController;

  beforeEach(async () => {
    const app: TestingModule = await Test.createTestingModule({
      controllers: [ScreenshotSvcController],
      providers: [ScreenshotSvcService],
    }).compile();

    screenshotSvcController = app.get<ScreenshotSvcController>(
      ScreenshotSvcController,
    );
  });

  describe('root', () => {
    it('should return "Hello World!"', () => {
      expect(screenshotSvcController.getHello()).toBe('Hello World!');
    });
  });
});
