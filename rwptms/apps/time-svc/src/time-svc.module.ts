import { Module } from '@nestjs/common';
import { TimeSvcController } from './time-svc.controller';
import { TimeSvcService } from './time-svc.service';

@Module({
  imports: [],
  controllers: [TimeSvcController],
  providers: [TimeSvcService],
})
export class TimeSvcModule {}
