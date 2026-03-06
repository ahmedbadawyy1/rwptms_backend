import { Injectable } from '@nestjs/common';

@Injectable()
export class ReportSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
