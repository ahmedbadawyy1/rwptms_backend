import { Controller, Get } from '@nestjs/common';
import { AdminSvcService } from './admin-svc.service';

@Controller()
export class AdminSvcController {
  constructor(private readonly adminSvcService: AdminSvcService) {}

  @Get()
  getHello(): string {
    return this.adminSvcService.getHello();
  }
}
