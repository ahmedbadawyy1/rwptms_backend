import { BoundedTtlLruCache } from './bounded-ttl-lru';

describe('BoundedTtlLruCache', () => {
  it('evicts the least recently used entry when max size is exceeded', () => {
    const cache = new BoundedTtlLruCache<string>(2, 60_000);
    cache.set('a', '1');
    cache.set('b', '2');
    expect(cache.get('a')).toBe('1');
    cache.set('c', '3');
    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe('1');
    expect(cache.get('c')).toBe('3');
    expect(cache.size).toBe(2);
  });

  it('drops entries after TTL', () => {
    let now = 1_000;
    const cache = new BoundedTtlLruCache<string>(4, 50, () => now);
    cache.set('a', '1');
    now = 1_049;
    expect(cache.get('a')).toBe('1');
    now = 1_050;
    expect(cache.get('a')).toBeUndefined();
    expect(cache.size).toBe(0);
  });
});
