/** @vitest-environment node */
import { spawn } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const startScript = path.join(process.cwd(), "scripts", "start.sh");

type RunResult = { code: number | null; stdout: string; stderr: string };

function makeAppRoot(withBuild: boolean) {
  const root = mkdtempSync(path.join(tmpdir(), "start-guard-"));
  mkdirSync(path.join(root, "logs"));
  mkdirSync(path.join(root, "scripts"));
  copyFileSync(startScript, path.join(root, "scripts", "start.sh"));
  if (withBuild) {
    mkdirSync(path.join(root, ".next"));
    writeFileSync(path.join(root, ".next", "BUILD_ID"), "test-build");
  }
  const bin = path.join(root, "bin");
  mkdirSync(bin);
  const callsPath = path.join(root, "calls.log");
  const lsofPath = path.join(bin, "lsof");
  const npmPath = path.join(bin, "npm");
  const lsofCount = path.join(root, "lsof.count");
  const npm = path.join(bin, "npm");
  writeFileSync(npm, `#!/bin/sh\necho "npm $@" >> "${callsPath}"\n`);
  chmodSync(npm, 0o755);
  const lsof = path.join(bin, "lsof");
  const lsofArgsPath = path.join(root, "lsof-args.log");
  // 실제 lsof처럼 흉내 낸다: LISTEN 필터가 있으면 established 연결은 PID를
  // 돌려주지 않는다. 필터가 없으면(수정 전 동작) established도 점유로 잡힌다.
  writeFileSync(
    lsof,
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
  chmodSync(lsof, 0o755);
  return { root, bin, callsPath, lsofPath, npmPath, lsofArgsPath };
}

function runStart(
  app: { root: string; bin: string; lsofPath: string; npmPath: string },
  args: string[],
  opts: { occupiedCalls: string; port: string; kind?: string },
): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn("bash", [path.join(app.root, "scripts", "start.sh"), ...args], {
      cwd: app.root,
      env: {
        ...process.env,
        PATH: `${app.bin}:${process.env.PATH ?? ""}`,
        ASSET_PORT: opts.port,
        LSOF_BIN: app.lsofPath,
        NPM_BIN: app.npmPath,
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

describe("start guard (scripts/start.sh)", () => {
  it("포트가 점유 중이면 기본적으로 종료하지 않고 실패한다", async () => {
    const app = makeAppRoot(true);

    const result = await runStart(app, [], { occupiedCalls: "99", port: "44001" });

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/사용 중이라 서버를 시작하지 않습니다/);
    expect(result.stderr).toContain("44001");
    expect(result.stderr).toMatch(/scripts\/stop\.sh/);
    expect(existsSync(app.callsPath)).toBe(false);
    // 포트 탐지는 TCP LISTEN 소켓만 대상으로 해야 한다.
    const lsofArgs = readFileSync(app.lsofArgsPath, "utf8");
    expect(lsofArgs).toContain("LISTEN");
    expect(lsofArgs).toContain("44001");
  }, 15000);

  it("LISTEN이 아닌 established 연결만 있으면 시작을 막지 않는다", async () => {
    const app = makeAppRoot(true);

    const result = await runStart(app, [], { occupiedCalls: "99", port: "44005", kind: "established" });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toMatch(/사용 중이라 서버를 시작하지 않습니다/);
    expect(readFileSync(app.callsPath, "utf8")).toContain("npm start");
    expect(readFileSync(app.lsofArgsPath, "utf8")).toContain("LISTEN");
  }, 15000);

  it("--force여도 established 연결만 있으면 종료 신호를 보내지 않는다", async () => {
    const app = makeAppRoot(true);

    const result = await runStart(app, ["--force"], {
      occupiedCalls: "99",
      port: "44006",
      kind: "established",
    });

    expect(result.code).toBe(0);
    expect(readFileSync(app.callsPath, "utf8")).toContain("npm start");
    const startLog = readFileSync(path.join(app.root, "logs", "start.log"), "utf8");
    expect(startLog).not.toMatch(/Force-restarting/);
    expect(startLog).not.toMatch(/SIGKILL/);
    expect(readFileSync(app.lsofArgsPath, "utf8")).toContain("LISTEN");
  }, 15000);

  it("포트가 비어 있으면 npm start를 실행한다", async () => {
    const app = makeAppRoot(true);

    const result = await runStart(app, [], { occupiedCalls: "0", port: "44002" });

    expect(result.code).toBe(0);
    expect(readFileSync(app.callsPath, "utf8")).toContain("npm start");
  }, 15000);

  it("--force면 점유 프로세스에 종료 신호를 보내고 시작한다", async () => {
    const app = makeAppRoot(true);

    const result = await runStart(app, ["--force"], { occupiedCalls: "1", port: "44003" });

    expect(result.code).toBe(0);
    expect(readFileSync(app.callsPath, "utf8")).toContain("npm start");
    expect(readFileSync(path.join(app.root, "logs", "start.log"), "utf8")).toMatch(
      /Force-restarting/,
    );
    // 초기 탐지·종료 대기·잔존 확인 탐지가 모두 LISTEN 필터를 거쳐야 한다.
    const lsofArgs = readFileSync(app.lsofArgsPath, "utf8").trim().split("\n");
    expect(lsofArgs.length).toBeGreaterThanOrEqual(3);
    for (const args of lsofArgs) {
      expect(args).toContain("LISTEN");
      expect(args).toContain("44003");
    }
  }, 15000);

  it("빌드가 없으면 포트 확인 전에 실패한다", async () => {
    const app = makeAppRoot(false);

    const result = await runStart(app, [], { occupiedCalls: "99", port: "44004" });

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/프로덕션 빌드가 없습니다/);
    expect(existsSync(app.callsPath)).toBe(false);
  }, 15000);
});
