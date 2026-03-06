import { Injectable } from '@nestjs/common';

@Injectable()
export class ScreenshotSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
