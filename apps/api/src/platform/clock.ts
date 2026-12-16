export interface Clock {
  now(): Date
}

export const systemClock: Clock = { now: () => new Date() }

/** Manually advanced clock for tests and simulations. */
export class FixedClock implements Clock {
  constructor(private current: Date) {}

  now(): Date {
    return new Date(this.current)
  }

  set(instant: Date | string): void {
    this.current = new Date(instant)
  }

  advanceMs(ms: number): void {
    this.current = new Date(this.current.getTime() + ms)
  }
}
