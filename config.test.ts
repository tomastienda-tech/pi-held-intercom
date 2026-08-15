import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { getConfigPath, loadConfig } from "./config.ts";

async function withAgentDir<T>(agentDir: string, fn: () => T | Promise<T>): Promise<T> {
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
  try {
    return await fn();
  } finally {
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
  }
}

test("getConfigPath uses the centralized held-intercom runtime directory", () => {
  assert.equal(getConfigPath("/tmp/pi-agent/held-intercom"), join("/tmp/pi-agent", "held-intercom", "config.json"));
});

test("loadConfig reads config below PI_CODING_AGENT_DIR", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-intercom-config-"));

  try {
    const intercomDir = join(root, "held-intercom");
    mkdirSync(intercomDir, { recursive: true });
    writeFileSync(join(intercomDir, "config.json"), JSON.stringify({ status: "platform-test" }));

    await withAgentDir(root, () => {
      assert.equal(loadConfig().status, "platform-test");
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadConfig defaults to a bounded receiver approval queue", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-held-intercom-config-"));
  try {
    await withAgentDir(root, () => {
      assert.equal(loadConfig().approvalTimeoutMs, 120_000);
      assert.equal(loadConfig().maxPendingApprovals, 100);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadConfig accepts receiver approval bounds", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-held-intercom-config-"));
  try {
    mkdirSync(join(root, "held-intercom"), { recursive: true });
    writeFileSync(join(root, "held-intercom", "config.json"), JSON.stringify({ approvalTimeoutMs: 5_000, maxPendingApprovals: 8 }));
    await withAgentDir(root, () => {
      assert.equal(loadConfig().approvalTimeoutMs, 5_000);
      assert.equal(loadConfig().maxPendingApprovals, 8);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadConfig accepts a restart-stable intercom id", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-intercom-config-"));
  try {
    mkdirSync(join(root, "held-intercom"), { recursive: true });
    writeFileSync(join(root, "held-intercom", "config.json"), JSON.stringify({ stableId: " pinned-worker " }));
    await withAgentDir(root, () => {
      assert.equal(loadConfig().stableId, "pinned-worker");
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("loadConfig rejects invalid receiver approval bounds", async () => {
  const root = mkdtempSync(join(tmpdir(), "pi-held-intercom-config-"));
  try {
    mkdirSync(join(root, "held-intercom"), { recursive: true });
    writeFileSync(join(root, "held-intercom", "config.json"), JSON.stringify({ approvalTimeoutMs: 0 }));

    await withAgentDir(root, () => {
      assert.throws(
        () => loadConfig(),
        /Failed to load intercom config.*"approvalTimeoutMs" must be a positive integer/,
      );
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
