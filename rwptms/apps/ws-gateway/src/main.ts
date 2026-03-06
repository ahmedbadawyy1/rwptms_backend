import { NestFactory } from '@nestjs/core';
import { WsGatewayModule } from './ws-gateway.module';

async function bootstrap() {
  const app = await NestFactory.create(WsGatewayModule);
  await app.listen(process.env.PORT ?? 3011);
}
bootstrap();
