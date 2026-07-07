import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { SupportTicket, SupportTicketMessage } from './entities';
import { SupportSvcController } from './support-svc.controller';
import { SupportTicketService } from './services/support-ticket.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('SUPPORT_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5457/rwptms_support',
        entities: [SupportTicket, SupportTicketMessage],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([SupportTicket, SupportTicketMessage]),
  ],
  controllers: [SupportSvcController],
  providers: [
    SupportTicketService,
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [config.get<string>('NATS_URL') ?? 'nats://localhost:4222'],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class SupportSvcModule {}
