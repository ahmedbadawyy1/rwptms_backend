/** Lightweight in-memory circuit breaker (per downstream service key). */
export type CircuitState = 'closed' | 'open' | 'half_open';

export class CircuitBreaker {
  private failureTimestamps: number[] = [];
  private state: CircuitState = 'closed';
  private openedAt = 0;

  constructor(
    private readonly failureThreshold = 5,
    private readonly windowMs = 30_000,
    private readonly openMs = 15_000,
  ) {}

  getState(): CircuitState {
    this.refreshState();
    return this.state;
  }

  canExecute(): boolean {
    this.refreshState();
    return this.state !== 'open';
  }

  recordSuccess(): void {
    this.failureTimestamps = [];
    this.state = 'closed';
    this.openedAt = 0;
  }

  recordFailure(): void {
    const now = Date.now();
    this.failureTimestamps.push(now);
    this.failureTimestamps = this.failureTimestamps.filter(
      (t) => now - t <= this.windowMs,
    );
    if (this.failureTimestamps.length >= this.failureThreshold) {
      this.state = 'open';
      this.openedAt = now;
    }
  }

  private refreshState(): void {
    if (this.state !== 'open') return;
    if (Date.now() - this.openedAt >= this.openMs) {
      this.state = 'half_open';
    }
  }
}

export class CircuitBreakerRegistry {
  private readonly breakers = new Map<string, CircuitBreaker>();

  get(key: string): CircuitBreaker {
    let breaker = this.breakers.get(key);
    if (!breaker) {
      breaker = new CircuitBreaker();
      this.breakers.set(key, breaker);
    }
    return breaker;
  }

  reset(key?: string): void {
    if (key) {
      this.breakers.delete(key);
      return;
    }
    this.breakers.clear();
  }
}
