import test from "node:test";
import assert from "node:assert/strict";

import { InboundApprovalGate } from "./inbound-approval-gate.ts";

interface TestMessage {
  id: string;
  sender: string;
  text: string;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

test("the gate holds content until the receiving user approves it", async () => {
  const answer = deferred<boolean>();
  const settled: string[] = [];
  const pendingCounts: number[] = [];
  const gate = new InboundApprovalGate<TestMessage>({
    timeoutMs: 1_000,
    maxPending: 4,
    getContext: () => ({
      hasUI: true,
      mode: "tui",
      confirm: () => answer.promise,
    }),
    describe: (message) => ({ title: `From ${message.sender}`, body: message.text }),
    onSettled: (_message, status) => settled.push(status),
    onPendingCountChanged: (count) => pendingCounts.push(count),
  });

  gate.hold({ id: "message-1", sender: "planner", text: "Freeze this folder" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(settled, []);
  assert.equal(gate.pendingCount, 1);

  answer.resolve(true);
  await gate.promptPending();

  assert.deepEqual(settled, ["approved"]);
  assert.equal(gate.pendingCount, 0);
  assert.deepEqual(pendingCounts, [1, 0]);
  gate.dispose();
});

test("a user rejection never becomes an approval", async () => {
  const settled: string[] = [];
  const gate = new InboundApprovalGate<TestMessage>({
    timeoutMs: 1_000,
    maxPending: 4,
    getContext: () => ({ hasUI: true, mode: "tui", confirm: async () => false }),
    describe: (message) => ({ title: message.sender, body: message.text }),
    onSettled: (_message, status) => settled.push(status),
  });

  gate.hold({ id: "message-1", sender: "planner", text: "Do not release" });
  await gate.promptPending();

  assert.deepEqual(settled, ["rejected"]);
  assert.equal(gate.pendingCount, 0);
  gate.dispose();
});

test("a held message expires without UI and cannot later be approved", async () => {
  const settled: string[] = [];
  const gate = new InboundApprovalGate<TestMessage>({
    timeoutMs: 20,
    maxPending: 4,
    getContext: () => ({ hasUI: false, mode: "print", confirm: async () => true }),
    describe: (message) => ({ title: message.sender, body: message.text }),
    onSettled: (_message, status) => settled.push(status),
  });

  gate.hold({ id: "message-1", sender: "planner", text: "Expire me" });
  await new Promise((resolve) => setTimeout(resolve, 40));

  assert.deepEqual(settled, ["expired"]);
  assert.equal(gate.pendingCount, 0);
  gate.dispose();
});

test("cancelling the active approval closes it and emits one terminal state", async () => {
  const settled: string[] = [];
  const gate = new InboundApprovalGate<TestMessage>({
    timeoutMs: 1_000,
    maxPending: 4,
    getContext: () => ({
      hasUI: true,
      mode: "tui",
      confirm: (_title, _body, options) => new Promise<boolean>((resolve) => {
        options.signal.addEventListener("abort", () => resolve(false), { once: true });
      }),
    }),
    describe: (message) => ({ title: message.sender, body: message.text }),
    onSettled: (_message, status) => settled.push(status),
  });

  gate.hold({ id: "message-1", sender: "planner", text: "Cancel me" });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(gate.cancel("message-1"), true);
  await gate.promptPending();

  assert.deepEqual(settled, ["cancelled"]);
  assert.equal(gate.cancel("message-1"), false);
  gate.dispose();
});
