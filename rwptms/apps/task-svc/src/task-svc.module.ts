import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClientProxyFactory, Transport } from '@nestjs/microservices';
import { TaskSvcController } from './task-svc.controller';
import { TaskSvcService } from './task-svc.service';
import {
  Task,
  TaskComment,
  TaskDependency,
  TaskHistory,
  TaskAttachment,
} from './entities';
import { TaskService } from './services/task.service';
import { TaskStateMachineService } from './services/task-state-machine.service';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    TypeOrmModule.forRootAsync({
      imports: [ConfigModule],
      useFactory: (config: ConfigService) => ({
        type: 'postgres',
        url:
          config.get<string>('TASKS_DB_URL') ??
          'postgresql://rwptms:rwptms_secret@localhost:5436/rwptms_tasks',
        entities: [
          Task,
          TaskDependency,
          TaskComment,
          TaskAttachment,
          TaskHistory,
        ],
        autoLoadEntities: true,
        synchronize: process.env.NODE_ENV !== 'production',
      }),
      inject: [ConfigService],
    }),
    TypeOrmModule.forFeature([
      Task,
      TaskComment,
      TaskDependency,
      TaskHistory,
      TaskAttachment,
    ]),
  ],
  controllers: [TaskSvcController],
  providers: [
    TaskSvcService,
    TaskService,
    TaskStateMachineService,
    {
      provide: 'PROJECT_SERVICE',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
    {
      provide: 'EVENT_CLIENT',
      useFactory: (config: ConfigService) =>
        ClientProxyFactory.create({
          transport: Transport.NATS,
          options: {
            servers: [
              config.get<string>('NATS_URL') ?? 'nats://localhost:4222',
            ],
          },
        }),
      inject: [ConfigService],
    },
  ],
})
export class TaskSvcModule {}
