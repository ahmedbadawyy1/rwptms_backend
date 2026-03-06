import { Module } from '@nestjs/common';
import { NotifSvcController } from './notif-svc.controller';
import { NotifSvcService } from './notif-svc.service';

@Module({
  imports: [],
  controllers: [NotifSvcController],
  providers: [NotifSvcService],
})
export class NotifSvcModule {}
