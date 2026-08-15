import test from "node:test";
import assert from "node:assert/strict";

import { ApprovalQueue } from "./approval-queue.ts";

test("a held message cannot be released without an explicit approval", () => {
  const queue = new ApprovalQueue<string>({ timeoutMs: 1_000, maxPending: 4 });

  const held = queue.hold("message-1", "peer text", 100);

  assert.equal(held.accepted, true);
  assert.equal(queue.pendingCount, 1);
  assert.equal(queue.next(100)?.id, "message-1");
  assert.equal(queue.settle("message-1", "approved", 200)?.status, "approved");
  assert.equal(queue.pendingCount, 0);
});

test("expired messages leave the queue without approval", () => {
  const queue = new ApprovalQueue<string>({ timeoutMs: 1_000, maxPending: 4 });
  queue.hold("message-1", "peer text", 100);

  assert.deepEqual(queue.expire(1_099), []);
  assert.deepEqual(queue.expire(1_100).map((entry) => entry.status), ["expired"]);
  assert.equal(queue.pendingCount, 0);
  assert.equal(queue.settle("message-1", "approved", 1_101), undefined);
});

test("duplicate ids and a full queue fail closed", () => {
  const queue = new ApprovalQueue<string>({ timeoutMs: 1_000, maxPending: 1 });

  assert.equal(queue.hold("message-1", "first", 0).accepted, true);
  assert.deepEqual(queue.hold("message-1", "duplicate", 1), { accepted: false, reason: "duplicate" });
  assert.deepEqual(queue.hold("message-2", "overflow", 1), { accepted: false, reason: "full" });
  assert.equal(queue.pendingCount, 1);
});

test("cancellation removes a held message exactly once", () => {
  const queue = new ApprovalQueue<string>({ timeoutMs: 1_000, maxPending: 4 });
  queue.hold("message-1", "peer text", 0);

  assert.equal(queue.settle("message-1", "cancelled", 20)?.status, "cancelled");
  assert.equal(queue.settle("message-1", "cancelled", 21), undefined);
  assert.equal(queue.pendingCount, 0);
});
