import { Controller, Get } from '@nestjs/common';
import { NotifSvcService } from './notif-svc.service';

@Controller()
export class NotifSvcController {
  constructor(private readonly notifSvcService: NotifSvcService) {}

  @Get()
  getHello(): string {
    return this.notifSvcService.getHello();
  }
}
