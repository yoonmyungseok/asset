/** @vitest-environment node */
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const stopScript = path.join(process.cwd(), "scripts", "stop.sh");

type RunResult = { code: number | null; stdout: string; stderr: string };

function makeAppRoot() {
  const root = mkdtempSync(path.join(tmpdir(), "stop-guard-"));
  mkdirSync(path.join(root, "scripts"));
  copyFileSync(stopScript, path.join(root, "scripts", "stop.sh"));
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const lsofPath = path.join(bin, "lsof");
  const lsofCount = path.join(root, "lsof.count");
  const lsofArgsPath = path.join(root, "lsof-args.log");
  // 실제 lsof처럼 흉내 낸다: LISTEN 필터가 있으면 established 연결은 PID를
  // 돌려주지 않는다. 필터가 없으면(수정 전 동작) established도 점유로 잡힌다.
  writeFileSync(
    lsofPath,
    [
      "#!/bin/sh",
      `n=$(cat "${lsofCount}" 2>/dev/null || echo 0)`,
      "n=$((n+1))",
      `echo "$n" > "${lsofCount}"`,
      `printf '%s\\n' "$*" >> "${lsofArgsPath}"`,
      'case "$*" in',
      "  *LISTEN*)",
      '    if [ "$STUB_KIND" != "established" ] && [ "$n" -le "$STUB_OCCUPIED_CALLS" ]; then echo "$STUB_FAKE_PID"; fi',
      "    ;;",
      "  *)",
      '    if [ "$n" -le "$STUB_OCCUPIED_CALLS" ]; then echo "$STUB_FAKE_PID"; fi',
      "    ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(lsofPath, 0o755);
  return { root, bin, lsofPath, lsofArgsPath };
}

function runStop(
  app: { root: string; bin: string; lsofPath: string },
  opts: { occupiedCalls: string; port: string; kind?: string },
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn("bash", [path.join(app.root, "scripts", "stop.sh")], {
      cwd: app.root,
      env: {
        ...process.env,
        PATH: `${app.bin}:${process.env.PATH ?? ""}`,
        ASSET_PORT: opts.port,
        LSOF_BIN: app.lsofPath,
        STUB_OCCUPIED_CALLS: opts.occupiedCalls,
        STUB_KIND: opts.kind ?? "listen",
        STUB_FAKE_PID: "2147483647",
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("stop guard (scripts/stop.sh)", () => {
  it("점유 프로세스가 없으면 종료 없이 안내하고 끝난다", async () => {
    const app = makeAppRoot();

    const result = await runStop(app, { occupiedCalls: "0", port: "44011" });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/No process running on port 44011/);
  }, 15000);

  it("SIGTERM 후 종료되면 SIGKILL 없이 종료를 보고한다", async () => {
    const app = makeAppRoot();

    const result = await runStop(app, { occupiedCalls: "1", port: "44012" });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/Stopped server on port 44012 \(PID: 2147483647\)/);
    expect(result.stdout).not.toContain("SIGKILL");
    // 종료 대기·잔존 확인 탐지도 모두 LISTEN 필터를 거쳐야 한다.
    const lsofArgs = readFileSync(app.lsofArgsPath, "utf8");
    expect(lsofArgs).toContain("LISTEN");
    expect(lsofArgs).toContain("44012");
  }, 15000);

  it("LISTEN이 아닌 established 연결만 있으면 종료 대상이 없다", async () => {
    const app = makeAppRoot();

    const result = await runStop(app, { occupiedCalls: "999", port: "44014", kind: "established" });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/No process running on port 44014/);
    expect(result.stdout).not.toContain("Stopped server");
    expect(readFileSync(app.lsofArgsPath, "utf8")).toContain("LISTEN");
  }, 15000);

  it("SIGTERM 후에도 남아 있으면 10초 대기 뒤 SIGKILL한다", async () => {
    const app = makeAppRoot();

    const result = await runStop(app, { occupiedCalls: "999", port: "44013" });

    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/Stopped server on port 44013 \(SIGKILL:/);
  }, 25000);
});
