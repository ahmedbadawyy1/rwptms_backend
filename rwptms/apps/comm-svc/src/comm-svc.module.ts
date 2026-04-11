import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import {
  Channel,
  ChannelMember,
  Message,
  MessageAttachment,
  VoiceRoom,
  VoiceParticipant,
} from './entities';
import { CommSvcController } from './comm-svc.controller';
import { ChannelService } from './services/channel.service';
import { MessageService } from './services/message.service';
import { VoiceService } from './services/voice.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('COMM_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5443/rwptms_comm',
        entities: [
          Channel,
          ChannelMember,
          Message,
          MessageAttachment,
          VoiceRoom,
          VoiceParticipant,
        ],
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Channel,
      ChannelMember,
      Message,
      MessageAttachment,
      VoiceRoom,
      VoiceParticipant,
    ]),
  ],
  controllers: [CommSvcController],
  providers: [
    ChannelService,
    MessageService,
    VoiceService,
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
    {
      provide: 'USER_SERVICE',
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
export class CommSvcModule {}
