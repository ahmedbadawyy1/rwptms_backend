import { Injectable } from '@nestjs/common';

@Injectable()
export class TimeSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
