import { Injectable } from '@nestjs/common';

@Injectable()
export class ProjectSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
