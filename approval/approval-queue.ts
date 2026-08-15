export type ApprovalDecision = "approved" | "rejected" | "expired" | "cancelled" | "superseded";

export interface HeldApproval<T> {
  id: string;
  value: T;
  heldAt: number;
  expiresAt: number;
}

export interface SettledApproval<T> extends HeldApproval<T> {
  status: ApprovalDecision;
  settledAt: number;
}

export type HoldResult =
  | { accepted: true }
  | { accepted: false; reason: "duplicate" | "full" };

export interface ApprovalQueueOptions {
  timeoutMs: number;
  maxPending: number;
}

export class ApprovalQueue<T> {
  private readonly timeoutMs: number;
  private readonly maxPending: number;
  private readonly pending = new Map<string, HeldApproval<T>>();

  constructor(options: ApprovalQueueOptions) {
    if (!Number.isSafeInteger(options.timeoutMs) || options.timeoutMs <= 0) {
      throw new Error("timeoutMs must be a positive integer");
    }
    if (!Number.isSafeInteger(options.maxPending) || options.maxPending <= 0) {
      throw new Error("maxPending must be a positive integer");
    }
    this.timeoutMs = options.timeoutMs;
    this.maxPending = options.maxPending;
  }

  get pendingCount(): number {
    return this.pending.size;
  }

  hold(id: string, value: T, now: number = Date.now()): HoldResult {
    if (this.pending.has(id)) {
      return { accepted: false, reason: "duplicate" };
    }
    if (this.pending.size >= this.maxPending) {
      return { accepted: false, reason: "full" };
    }
    this.pending.set(id, {
      id,
      value,
      heldAt: now,
      expiresAt: now + this.timeoutMs,
    });
    return { accepted: true };
  }

  next(now: number = Date.now()): HeldApproval<T> | undefined {
    this.expire(now);
    return this.pending.values().next().value;
  }

  get(id: string): HeldApproval<T> | undefined {
    return this.pending.get(id);
  }

  settle(id: string, status: ApprovalDecision, now: number = Date.now()): SettledApproval<T> | undefined {
    const entry = this.pending.get(id);
    if (!entry) {
      return undefined;
    }
    this.pending.delete(id);
    return { ...entry, status, settledAt: now };
  }

  expire(now: number = Date.now()): SettledApproval<T>[] {
    const expired: SettledApproval<T>[] = [];
    for (const [id, entry] of this.pending) {
      if (entry.expiresAt > now) {
        continue;
      }
      this.pending.delete(id);
      expired.push({ ...entry, status: "expired", settledAt: now });
    }
    return expired;
  }

  drain(status: Exclude<ApprovalDecision, "approved">, now: number = Date.now()): SettledApproval<T>[] {
    const settled: SettledApproval<T>[] = [];
    for (const id of [...this.pending.keys()]) {
      const entry = this.settle(id, status, now);
      if (entry) settled.push(entry);
    }
    return settled;
  }
}
