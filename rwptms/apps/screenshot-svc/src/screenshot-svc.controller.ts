import { Controller, Get } from '@nestjs/common';
import { ScreenshotSvcService } from './screenshot-svc.service';

@Controller()
export class ScreenshotSvcController {
  constructor(private readonly screenshotSvcService: ScreenshotSvcService) {}

  @Get()
  getHello(): string {
    return this.screenshotSvcService.getHello();
  }
}
