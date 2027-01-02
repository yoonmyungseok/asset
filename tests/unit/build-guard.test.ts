/** @vitest-environment node */
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

const buildScript = path.join(process.cwd(), "scripts", "build.sh");

type RunResult = { code: number | null; stdout: string; stderr: string };

function makeStubs() {
  const dir = mkdtempSync(path.join(tmpdir(), "build-guard-"));
  const callsPath = path.join(dir, "calls.log");
  for (const name of ["prisma", "next"]) {
    const file = path.join(dir, name);
    writeFileSync(file, `#!/bin/sh\necho "${name} $@" >> "$BUILD_STUB_CALLS"\n`);
    chmodSync(file, 0o755);
  }
  // 점유 PID를 환경변수로 흉내 내는 lsof 스텁 (실제 lsof 탐색 로직은 스크립트가 PATH로 위임)
  const lsof = path.join(dir, "lsof");
  writeFileSync(lsof, '#!/bin/sh\nif [ -n "$BUILD_STUB_LSOFT_PID" ]; then echo "$BUILD_STUB_LSOFT_PID"; fi\n');
  chmodSync(lsof, 0o755);
  return { dir, callsPath };
}

function runBuild(stubDir: string, callsPath: string, lsoftPid: string): Promise<RunResult> {
  return new Promise((resolve) => {
    const child = spawn("bash", [buildScript], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        PATH: `${stubDir}:${process.env.PATH ?? ""}`,
        BUILD_STUB_CALLS: callsPath,
        BUILD_STUB_LSOFT_PID: lsoftPid,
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
    const { dir, callsPath } = makeStubs();

    const result = await runBuild(dir, callsPath, "25998");

    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/빌드를 시작하지 않습니다/);
    expect(result.stderr).toContain("25998");
    expect(existsSync(callsPath)).toBe(false);
  }, 15000);

  it("포트가 비어 있으면 prisma generate와 next build를 실행한다", async () => {
    const { dir, callsPath } = makeStubs();

    const result = await runBuild(dir, callsPath, "");

    expect(result.code).toBe(0);
    expect(result.stderr).not.toMatch(/빌드를 시작하지 않습니다/);
    const calls = readFileSync(callsPath, "utf8");
    expect(calls).toContain("prisma generate");
    expect(calls).toContain("next build");
  }, 15000);
});
