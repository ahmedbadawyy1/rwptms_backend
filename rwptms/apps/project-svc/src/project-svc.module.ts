import { Module } from '@nestjs/common';
import { ProjectSvcController } from './project-svc.controller';
import { ProjectSvcService } from './project-svc.service';

@Module({
  imports: [],
  controllers: [ProjectSvcController],
  providers: [ProjectSvcService],
})
export class ProjectSvcModule {}
