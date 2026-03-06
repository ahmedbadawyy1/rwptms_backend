import { Module } from '@nestjs/common';
import { ReportSvcController } from './report-svc.controller';
import { ReportSvcService } from './report-svc.service';

@Module({
  imports: [],
  controllers: [ReportSvcController],
  providers: [ReportSvcService],
})
export class ReportSvcModule {}
