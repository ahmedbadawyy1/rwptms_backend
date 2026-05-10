import { INestApplication, Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { createClient } from 'redis';
import type { ServerOptions } from 'socket.io';

const logger = new Logger('RedisIoAdapter');

/**
 * Enables multi-instance Socket.IO via Redis pub/sub. Safe to deploy with a single replica (adapter still works).
 */
export class RedisIoAdapter extends IoAdapter {
  private adapterConstructor: ReturnType<typeof createAdapter> | null = null;

  constructor(
    app: INestApplication,
    private readonly redisUrl: string,
  ) {
    super(app);
  }

  async connectToRedis(): Promise<void> {
    const pubClient = createClient({ url: this.redisUrl });
    const subClient = pubClient.duplicate();

    const onErr = (label: string) => (err: Error) =>
      logger.error(`Redis ${label} error: ${err.message}`);

    pubClient.on('error', onErr('pub'));
    subClient.on('error', onErr('sub'));

    await Promise.all([pubClient.connect(), subClient.connect()]);
    this.adapterConstructor = createAdapter(pubClient, subClient);
    logger.log('Socket.IO Redis adapter connected');
  }

  createIOServer(port: number, options?: ServerOptions): ReturnType<
    IoAdapter['createIOServer']
  > {
    const server = super.createIOServer(port, options) as ReturnType<
      IoAdapter['createIOServer']
    >;
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor);
    }
    return server;
  }
}
