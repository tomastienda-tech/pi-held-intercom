import {
  ApprovalQueue,
  type ApprovalDecision,
  type HoldResult,
  type SettledApproval,
} from "./approval-queue.ts";

export interface ApprovalPromptContext {
  hasUI: boolean;
  mode: "tui" | "rpc" | "json" | "print" | string;
  confirm(title: string, body: string, options: { signal: AbortSignal }): Promise<boolean>;
}

export interface ApprovalPromptDescription {
  title: string;
  body: string;
}

export interface ApprovableMessage {
  id: string;
}

export interface InboundApprovalGateOptions<T extends ApprovableMessage> {
  timeoutMs: number;
  maxPending: number;
  getContext(): ApprovalPromptContext | undefined;
  describe(value: T): ApprovalPromptDescription;
  onSettled(value: T, status: ApprovalDecision): void;
  onPendingCountChanged?(count: number): void;
}

export class InboundApprovalGate<T extends ApprovableMessage> {
  private readonly queue: ApprovalQueue<T>;
  private readonly options: InboundApprovalGateOptions<T>;
  private readonly expiryTimers = new Map<string, NodeJS.Timeout>();
  private promptPromise: Promise<void> | undefined;
  private activePrompt: { id: string; controller: AbortController } | undefined;
  private disposed = false;

  constructor(options: InboundApprovalGateOptions<T>) {
    this.options = options;
    this.queue = new ApprovalQueue<T>({
      timeoutMs: options.timeoutMs,
      maxPending: options.maxPending,
    });
  }

  get pendingCount(): number {
    return this.queue.pendingCount;
  }

  hold(value: T): HoldResult | { accepted: false; reason: "disposed" } {
    if (this.disposed) {
      return { accepted: false, reason: "disposed" };
    }
    const result = this.queue.hold(value.id, value);
    if (!result.accepted) {
      return result;
    }

    const held = this.queue.get(value.id)!;
    const timer = setTimeout(() => this.settle(value.id, "expired"), Math.max(0, held.expiresAt - Date.now()));
    timer.unref?.();
    this.expiryTimers.set(value.id, timer);
    this.notifyPendingCount();
    void this.promptPending();
    return result;
  }

  cancel(id: string, status: "cancelled" | "superseded" = "cancelled"): boolean {
    return Boolean(this.settle(id, status));
  }

  promptPending(): Promise<void> {
    if (this.promptPromise) {
      return this.promptPromise;
    }
    const promptPromise = this.runPromptLoop().finally(() => {
      if (this.promptPromise === promptPromise) {
        this.promptPromise = undefined;
      }
    });
    this.promptPromise = promptPromise;
    return promptPromise;
  }

  dispose(status: "cancelled" | "expired" = "expired"): void {
    if (this.disposed) return;
    this.disposed = true;
    this.activePrompt?.controller.abort();
    this.activePrompt = undefined;
    for (const timer of this.expiryTimers.values()) clearTimeout(timer);
    this.expiryTimers.clear();
    const settled = this.queue.drain(status);
    for (const entry of settled) this.options.onSettled(entry.value, entry.status);
    this.notifyPendingCount();
  }

  private async runPromptLoop(): Promise<void> {
    while (!this.disposed) {
      const context = this.options.getContext();
      if (!context?.hasUI || context.mode !== "tui" || typeof context.confirm !== "function") {
        return;
      }
      const held = this.queue.next();
      if (!held) {
        return;
      }

      const controller = new AbortController();
      this.activePrompt = { id: held.id, controller };
      const description = this.options.describe(held.value);
      let approved: boolean;
      try {
        approved = await context.confirm(description.title, description.body, { signal: controller.signal });
      } catch {
        if (this.queue.get(held.id)) return;
        continue;
      } finally {
        if (this.activePrompt?.id === held.id) this.activePrompt = undefined;
      }

      if (!this.queue.get(held.id)) {
        continue;
      }
      this.settle(held.id, approved ? "approved" : "rejected");
    }
  }

  private settle(id: string, status: ApprovalDecision): SettledApproval<T> | undefined {
    const entry = this.queue.settle(id, status);
    if (!entry) return undefined;

    const timer = this.expiryTimers.get(id);
    if (timer) clearTimeout(timer);
    this.expiryTimers.delete(id);
    if (this.activePrompt?.id === id && (status === "expired" || status === "cancelled" || status === "superseded")) {
      this.activePrompt.controller.abort();
    }
    this.options.onSettled(entry.value, entry.status);
    this.notifyPendingCount();
    return entry;
  }

  private notifyPendingCount(): void {
    this.options.onPendingCountChanged?.(this.queue.pendingCount);
  }
}
