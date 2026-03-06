import { Injectable } from '@nestjs/common';

@Injectable()
export class AdminSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
