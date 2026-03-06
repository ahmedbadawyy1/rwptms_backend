import { Controller, Get } from '@nestjs/common';
import { ProjectSvcService } from './project-svc.service';

@Controller()
export class ProjectSvcController {
  constructor(private readonly projectSvcService: ProjectSvcService) {}

  @Get()
  getHello(): string {
    return this.projectSvcService.getHello();
  }
}
