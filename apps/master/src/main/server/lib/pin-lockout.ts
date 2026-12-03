export const PIN_MISS_LIMIT = 5;
export const PIN_LOCK_MS = 5 * 60 * 1000;
export const PIN_MISS_WINDOW_MS = 10 * 60 * 1000;

type Entry = { misses: number[]; lockedUntil: number | null };

/**
 * PIN misses and locks, per device. A PIN-only login cannot tell which waiter
 * mistyped, so the device that sent five PINs matching nobody waits five
 * minutes — never the whole floor (PRD 14 G5). One attempt per device runs at
 * a time, so parallel guesses cannot all pass the lock check before the first
 * miss is counted. In memory: a restart clears it.
 *
 * A miss is forgotten ten minutes after it was made, and by nothing else. A
 * successful login used to clear the count, so a phone holding one valid PIN
 * could guess four times, log in, and guess four more, for ever.
 */
export class PinLockout {
  private readonly entries = new Map<string, Entry>();
  private readonly inFlight = new Set<string>();

  constructor(
    private readonly limit = PIN_MISS_LIMIT,
    private readonly lockMs = PIN_LOCK_MS,
    private readonly windowMs = PIN_MISS_WINDOW_MS,
  ) {}

  /** When the device's lock ends, or null when it may try. */
  lockedUntil(device: string, now: number): number | null {
    const entry = this.entries.get(device);
    if (!entry || entry.lockedUntil === null) return null;
    if (entry.lockedUntil <= now) {
      this.entries.delete(device);
      return null;
    }
    return entry.lockedUntil;
  }

  /** Counts a PIN that matched nobody; returns the lock's end when it locks. */
  recordMiss(device: string, now: number): number | null {
    const active = this.lockedUntil(device, now);
    if (active !== null) return active;
    const recent = (this.entries.get(device)?.misses ?? []).filter((at) => now - at < this.windowMs);
    recent.push(now);
    if (recent.length >= this.limit) {
      const until = now + this.lockMs;
      this.entries.set(device, { misses: [], lockedUntil: until });
      return until;
    }
    this.entries.set(device, { misses: recent, lockedUntil: null });
    return null;
  }

  /** Claims the device for one attempt; false while another attempt from it is running. */
  tryBegin(device: string): boolean {
    if (this.inFlight.has(device)) return false;
    this.inFlight.add(device);
    return true;
  }

  /** Releases the device. Call it in a finally, so a thrown attempt cannot hold it. */
  end(device: string): void {
    this.inFlight.delete(device);
  }
}

export const pinLockout = new PinLockout();
