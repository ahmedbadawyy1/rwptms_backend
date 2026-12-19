import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';

@Injectable()
export class RedisService implements OnModuleDestroy {
  private client: Redis | null = null;

  constructor(private readonly config: ConfigService) {}

  getClient(): Redis {
    if (!this.client) {
      const url =
        this.config.get<string>('REDIS_URL') ?? 'redis://localhost:6379';
      this.client = new Redis(url, {
        maxRetriesPerRequest: 2,
        lazyConnect: false,
      });
    }
    return this.client;
  }

  async get(key: string): Promise<string | null> {
    return this.getClient().get(key);
  }

  async set(key: string, value: string, ttlSeconds?: number): Promise<void> {
    if (ttlSeconds != null) {
      await this.getClient().set(key, value, 'EX', ttlSeconds);
    } else {
      await this.getClient().set(key, value);
    }
  }

  async del(key: string): Promise<void> {
    await this.getClient().del(key);
  }

  async expire(key: string, seconds: number): Promise<void> {
    await this.getClient().expire(key, seconds);
  }

  async exists(key: string): Promise<boolean> {
    return (await this.getClient().exists(key)) === 1;
  }

  async incr(key: string): Promise<number> {
    return this.getClient().incr(key);
  }

  async type(key: string): Promise<string> {
    return this.getClient().type(key);
  }

  async hget(key: string, field: string): Promise<string | null> {
    return this.getClient().hget(key, field);
  }

  async hset(key: string, field: string, value: string): Promise<void> {
    await this.getClient().hset(key, field, value);
  }

  async hsetFields(key: string, fields: Record<string, string>): Promise<void> {
    const entries = Object.entries(fields);
    if (!entries.length) return;
    await this.getClient().hset(key, Object.fromEntries(entries));
  }

  async setNxPx(key: string, value: string, ttlMs: number): Promise<boolean> {
    const result = await this.getClient().set(key, value, 'PX', ttlMs, 'NX');
    return result === 'OK';
  }

  async ttl(key: string): Promise<number> {
    return this.getClient().ttl(key);
  }

  async sadd(key: string, ...members: string[]): Promise<void> {
    if (!members.length) return;
    await this.getClient().sadd(key, ...members);
  }

  async srem(key: string, ...members: string[]): Promise<void> {
    if (!members.length) return;
    await this.getClient().srem(key, ...members);
  }

  async smembers(key: string): Promise<string[]> {
    return this.getClient().smembers(key);
  }

  async sismember(key: string, member: string): Promise<boolean> {
    return (await this.getClient().sismember(key, member)) === 1;
  }

  async hdel(key: string, ...fields: string[]): Promise<void> {
    if (!fields.length) return;
    await this.getClient().hdel(key, ...fields);
  }

  async hgetall(key: string): Promise<Record<string, string>> {
    return this.getClient().hgetall(key);
  }

  async rpush(key: string, ...values: string[]): Promise<number> {
    if (!values.length) return this.getClient().llen(key);
    return this.getClient().rpush(key, ...values);
  }

  async ltrim(key: string, start: number, stop: number): Promise<void> {
    await this.getClient().ltrim(key, start, stop);
  }

  async lrange(key: string, start: number, stop: number): Promise<string[]> {
    return this.getClient().lrange(key, start, stop);
  }

  async lpop(key: string): Promise<string | null> {
    return this.getClient().lpop(key);
  }

  async lmove(source: string, destination: string): Promise<string | null> {
    return this.getClient().lmove(source, destination, 'LEFT', 'RIGHT');
  }

  async lrem(key: string, count: number, value: string): Promise<number> {
    return this.getClient().lrem(key, count, value);
  }

  async delMany(keys: string[]): Promise<void> {
    if (!keys.length) return;
    await this.getClient().del(...keys);
  }

  async expireMany(keys: string[], seconds: number): Promise<void> {
    if (!keys.length) return;
    const pipeline = this.getClient().pipeline();
    for (const key of keys) {
      pipeline.expire(key, seconds);
    }
    await pipeline.exec();
  }

  async eval(
    script: string,
    keys: string[],
    args: Array<string | number> = [],
  ): Promise<unknown> {
    return this.getClient().eval(
      script,
      keys.length,
      ...keys,
      ...args.map((arg) => String(arg)),
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      this.client.disconnect();
      this.client = null;
    }
  }
}
