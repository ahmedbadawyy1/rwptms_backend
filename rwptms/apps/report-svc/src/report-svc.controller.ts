import { Controller, Get } from '@nestjs/common';
import { ReportSvcService } from './report-svc.service';

@Controller()
export class ReportSvcController {
  constructor(private readonly reportSvcService: ReportSvcService) {}

  @Get()
  getHello(): string {
    return this.reportSvcService.getHello();
  }
}
