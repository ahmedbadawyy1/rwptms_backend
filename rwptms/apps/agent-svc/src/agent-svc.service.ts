import { Injectable } from '@nestjs/common';

@Injectable()
export class AgentSvcService {
  getHello(): string {
    return 'Hello World!';
  }
}
