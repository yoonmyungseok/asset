/** @vitest-environment node */
import { spawn } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const buildScript = path.join(process.cwd(), "scripts", "build.sh");

type RunResult = { code: number | null; stdout: string; stderr: string };

function makeAppRoot() {
  const root = mkdtempSync(path.join(tmpdir(), "build-guard-"));
  mkdirSync(path.join(root, "scripts"));
  copyFileSync(buildScript, path.join(root, "scripts", "build.sh"));
  const callsPath = path.join(root, "calls.log");
  const binDir = path.join(root, "node_modules", ".bin");
  mkdirSync(binDir, { recursive: true });
  for (const name of ["prisma", "next"]) {
    const file = path.join(binDir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $@" >> "${callsPath}"\n`);
    chmodSync(file, 0o755);
  }
  const lsofPath = path.join(root, "lsof-stub");
  const lsofArgsPath = path.join(root, "lsof-args.log");
  // 실제 lsof처럼 흉내 낸다: LISTEN 필터가 있으면 STUB_KIND가 listen일 때만
  // PID를 돌려준다. 필터가 없으면(수정 전 동작) established 연결도 점유로 잡힌다.
  writeFileSync(
    lsofPath,
    [
      "#!/bin/sh",
      `printf '%s\\n' "$*" >> "${lsofArgsPath}"`,
      'case "$*" in',
      "  *LISTEN*)",
      '    if [ "$STUB_KIND" = "listen" ] && [ -n "$STUB_FAKE_PID" ]; then echo "$STUB_FAKE_PID"; fi',
      "    ;;",
      "  *)",
      '    if [ -n "$STUB_FAKE_PID" ]; then echo "$STUB_FAKE_PID"; fi',
      "    ;;",
      "esac",
      "",
    ].join("\n"),
  );
  chmodSync(lsofPath, 0o755);
  return { root, callsPath, lsofPath, lsofArgsPath };
}

function runBuild(
  app: { root: string; lsofPath: string },
  opts: { fakePid: string; port: string; kind?: string },
): Promise<RunResult> {
  return new Promise((resolve) => {
    // npm run이 아닌 직접 실행(./build.sh) 상황을 그대로 재현한다.
    const child = spawn("./build.sh", [], {
      cwd: path.join(app.root, "scripts"),
      env: {
        ...process.env,
        ASSET_PORT: opts.port,
        LSOF_BIN: app.lsofPath,
        STUB_FAKE_PID: opts.fakePid,
        STUB_KIND: opts.kind ?? "listen",
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("build guard (scripts/build.sh)", () => {
  it("서버가 포트 점유 중이면 빌드를 거부하고 prisma/next를 실행하지 않는다", async () => {
    const app = makeAppRoot();

    const result = await runBuild(app, { fakePid: "25998", port: "44021" });

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/빌드를 시작하지 않습니다/);
    expect(result.stderr).toContain("25998");
    expect(existsSync(app.callsPath)).toBe(false);
    // 포트 탐지는 TCP LISTEN 소켓만 대상으로 해야 한다.
    const lsofArgs = readFileSync(app.lsofArgsPath, "utf8");
    expect(lsofArgs).toContain("LISTEN");
    expect(lsofArgs).toContain("44021");
  }, 15000);

  it("LISTEN이 아닌 established 연결만 있으면 빌드를 막지 않는다", async () => {
    const app = makeAppRoot();

    const result = await runBuild(app, { fakePid: "25998", port: "44023", kind: "established" });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toMatch(/빌드를 시작하지 않습니다/);
    const calls = readFileSync(app.callsPath, "utf8");
    expect(calls).toContain("prisma generate");
    expect(calls).toContain("next build");
    expect(readFileSync(app.lsofArgsPath, "utf8")).toContain("LISTEN");
  }, 15000);

  it("./build.sh 직접 실행해도 로컬 prisma/next를 찾아 빌드를 실행한다", async () => {
    const app = makeAppRoot();

    const result = await runBuild(app, { fakePid: "", port: "44022" });

    expect(result.code).toBe(0);
    expect(result.stderr).not.toMatch(/빌드를 시작하지 않습니다/);
    const calls = readFileSync(app.callsPath, "utf8");
    expect(calls).toContain("prisma generate");
    expect(calls).toContain("next build");
  }, 15000);
});
