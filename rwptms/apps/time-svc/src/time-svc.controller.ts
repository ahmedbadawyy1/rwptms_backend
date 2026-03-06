import { Controller, Get } from '@nestjs/common';
import { TimeSvcService } from './time-svc.service';

@Controller()
export class TimeSvcController {
  constructor(private readonly timeSvcService: TimeSvcService) {}

  @Get()
  getHello(): string {
    return this.timeSvcService.getHello();
  }
}
