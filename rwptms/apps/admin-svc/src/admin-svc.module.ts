import { Module } from '@nestjs/common';
import { AdminSvcController } from './admin-svc.controller';
import { AdminSvcService } from './admin-svc.service';

@Module({
  imports: [],
  controllers: [AdminSvcController],
  providers: [AdminSvcService],
})
export class AdminSvcModule {}
