import { Injectable } from '@nestjs/common';

@Injectable()
export class NotifSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
