import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
// Run only against an isolated, built checkout: this temporarily replaces its compiled launcher.
// Linux-only local smoke: node validation/knolo-mcp-launch-shutdown.mjs <built-knolo-checkout>
assert.equal(
  process.platform,
  "linux",
  "This smoke uses Linux ps to observe only its own child process.",
);
const repo = path.resolve(
  process.argv[2] || "research/contributions/knolo-core",
);
const baseRef = "5ae1761ceeced16a68453f5b65e2022299cf0947";
const fixedRef = "b0239207586eca98acd2d0346fbea9df64ae7de1";
assert.equal(
  await readFile(path.join(repo, "packages/box/src/launch.ts"), "utf8"),
  execFileSync("git", ["show", fixedRef + ":packages/box/src/launch.ts"], {
    cwd: repo,
    encoding: "utf8",
  }),
);
const require = createRequire(path.join(repo, "package.json"));
const ts = require("typescript");
const launchFile = path.join(repo, "packages/box/dist/launch.js");
const fixed = await readFile(launchFile);
const baselineTs = execFileSync(
  "git",
  ["show", baseRef + ":packages/box/src/launch.ts"],
  { cwd: repo, encoding: "utf8" },
);
const baseline = ts.transpileModule(baselineTs, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const imageDir = path.join(repo, "examples/atomic-output-review");
const pin = JSON.parse(await readFile(path.join(imageDir, "pin.json"), "utf8"));
async function prove(label, bytes, signal) {
  const home = await mkdtemp(path.join(os.tmpdir(), "knolo-real-launch-"));
  let parent, pid;
  try {
    await writeFile(launchFile, bytes);
    const out = path.join(home, "out");
    await mkdir(out);
    await writeFile(
      path.join(home, "box.json"),
      JSON.stringify({
        output: out,
        grokHome: path.join(home, "empty"),
        scopes: {
          files: { roots: [] },
          skills: { roots: [] },
          memory: { roots: [] },
          transcripts: { roots: [] },
        },
      }),
    );
    await writeFile(
      path.join(out, "knolo-mcp.json"),
      JSON.stringify({
        agentId: "reviewer",
        auditDir: path.join(home, "audit"),
        mounts: [
          {
            id: "atomic-output-review",
            path: path.join(imageDir, "review.v5"),
            sha256: pin.sha256,
            stateRoot: pin.stateRoot,
            policyPath: path.join(imageDir, "policy.json"),
            agents: ["reviewer"],
            principal: "box:reader",
          },
        ],
      }),
    );
    parent = spawn(
      process.execPath,
      [
        path.join(repo, "packages/box/bin/knolo-box.mjs"),
        "mcp",
        "--config",
        path.join(home, "box.json"),
      ],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    const ended = once(parent, "exit");
    let buffer = "",
      stderr = "";
    const waiters = new Map();
    parent.stdout.on("data", (part) => {
      buffer += part;
      while (buffer.includes("\n")) {
        const at = buffer.indexOf("\n"),
          line = buffer.slice(0, at);
        buffer = buffer.slice(at + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        if (m.id !== undefined) {
          waiters.get(m.id)?.(m);
        }
      }
    });
    parent.stderr.on("data", (part) => (stderr += part));
    async function call(id, method, params) {
      const result = new Promise((resolve) => waiters.set(id, resolve));
      parent.stdin.write(
        JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n",
      );
      let timer;
      try {
        return await Promise.race([
          result,
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(Error("MCP response timeout: " + stderr)),
              5000,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
        waiters.delete(id);
      }
    }
    const init = await call(1, "initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "ricepilot-launch-proof", version: "1" },
    });
    assert.equal(init.result.serverInfo.name, "knolo");
    const children = execFileSync(
      "ps",
      ["--no-headers", "-o", "pid=", "--ppid", String(parent.pid)],
      { encoding: "utf8" },
    )
      .trim()
      .split(/\s+/)
      .filter(Boolean)
      .map(Number);
    assert.equal(children.length, 1);
    pid = children[0];
    parent.stdin.write(
      JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }) +
        "\n",
    );
    const status = await call(2, "tools/call", {
      name: "knolo_status",
      arguments: {},
    });
    assert.equal(status.result.isError, undefined);
    const search = await call(3, "tools/call", {
      name: "knolo_search",
      arguments: { query: "staging ownership", limit: 2 },
    });
    assert.equal(search.result.isError, undefined);
    const payload = JSON.parse(
      search.result.content.find((c) => c.type === "text").text,
    );
    assert.ok(payload.hits.length > 0);
    parent.kill(signal);
    let timer;
    let exit;
    try {
      exit = await Promise.race([
        ended,
        new Promise((_, reject) => {
          timer = setTimeout(
            () => reject(Error("launcher stop timeout")),
            5000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
    let alive;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch (e) {
      if (e.code !== "ESRCH") throw e;
      alive = false;
    }
    const evidence = {
      label,
      signal,
      server: init.result.serverInfo.name,
      initialize_ok: true,
      status_ok: true,
      search_hits: payload.hits.length,
      receipt_count: payload.receipts.length,
      parent_exit_code: exit[0],
      parent_exit_signal: exit[1],
      child_alive_after_parent_exit: alive,
    };
    assert.equal(alive, label === "before");
    return evidence;
  } finally {
    if (parent && parent.exitCode === null && parent.signalCode === null)
      parent.kill("SIGKILL");
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch (e) {
        if (e.code !== "ESRCH") throw e;
      }
    }
    await writeFile(launchFile, fixed);
    await rm(home, {
      recursive: true,
      force: true,
      maxRetries: 3,
      retryDelay: 50,
    });
  }
}
const results = [];
try {
  for (const signal of ["SIGTERM", "SIGINT"]) {
    results.push(await prove("before", baseline, signal));
    results.push(await prove("after", fixed, signal));
  }
} finally {
  await writeFile(launchFile, fixed);
}
console.log(
  JSON.stringify(
    {
      checked_at: new Date().toISOString(),
      node: process.version,
      platform: process.platform,
      source_head: fixedRef,
      base: baseRef,
      public_pack_sha256: pin.sha256,
      transport: "local stdio",
      configuration:
        "public image and local audit directory; no HTTP or model endpoint configured",
      results,
    },
    null,
    2,
  ),
);
