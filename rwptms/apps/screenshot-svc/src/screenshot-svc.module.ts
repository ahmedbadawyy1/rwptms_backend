import { Module } from '@nestjs/common';
import { ScreenshotSvcController } from './screenshot-svc.controller';
import { ScreenshotSvcService } from './screenshot-svc.service';

@Module({
  imports: [],
  controllers: [ScreenshotSvcController],
  providers: [ScreenshotSvcService],
})
export class ScreenshotSvcModule {}
