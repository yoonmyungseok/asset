import { spawn, spawnSync, type ChildProcess, type SpawnOptionsWithStdioTuple } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runAccountSheet } from "../../scripts/run-account-sheet.mjs";
import { fixtureReport } from "../fixtures/account-sheet-child.mjs";

const fixture = fileURLToPath(new URL("../fixtures/account-sheet-child.mjs", import.meta.url));
const reader = fileURLToPath(new URL("../../scripts/read-google-sheet.mjs", import.meta.url));
const runner = fileURLToPath(new URL("../../scripts/run-account-sheet.mjs", import.meta.url));
function failure(validationCode: string, childExitCode: number | null = null, account: string | null = "ISA", unconfirmed = false) {
  return { exitCode: 3, output: {
    status: "VALIDATION_ERROR", account, childExitCode, validationCode,
    ...(unconfirmed ? { terminationStatus: "TERMINATION_UNCONFIRMED" } : {}),
  } };
}
const verification = {
  contractPassed: true, integrityStatus: "checks_passed", atomicityGuaranteed: false,
  warningCount: 0, missingCount: 0, elapsedMs: expect.any(Number),
};
const args = ["--account", "ISA"];
type Options = SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe">;

const UNSAFE_ENV = [
  "NODE_OPTIONS", "NODE_DEBUG", "NODE_DEBUG_NATIVE", "NODE_V8_COVERAGE", "NODE_INSPECT_RESUME_ON_START",
  "NODE_REDIRECT_WARNINGS", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA",
  "NODE_USE_ENV_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "SSLKEYLOGFILE", "OPENSSL_CONF",
  "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy",
  "DYLD_INSERT_LIBRARIES", "LD_PRELOAD", "NODE_TLS_REJECT_UNAUTHORIZED",
];

// 격리 명령 밖에서 테스트를 호출해도 사용자 조회 설정과 위험 환경변수를 합성 자식에게 전달하지 않는다.
beforeEach(() => {
  vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", undefined);
  vi.stubEnv("GOOGLE_ASSET_SPREADSHEET_ID", undefined);
  for (const key of UNSAFE_ENV) vi.stubEnv(key, undefined);
});
afterEach(() => vi.unstubAllEnvs());

// 운영 함수의 실행 대상과 옵션을 기록하고 테스트 자식만 실제로 시작한다.
function launcher(mode: string) {
  return vi.fn((executable: string, argv: string[], options: Options) => {
    const child = spawn(executable, [fixture, mode, argv[2]], options);
    if (mode === "streamError") {
      child.stdout.destroy(new Error("SECRET"));
      child.stderr.destroy(new Error("SECRET"));
    }
    if (mode === "truncated") child.stdout.destroy();
    return child;
  });
}

describe("고정 프로세스 실행과 수집", () => {
  it.each(["ISA", "DC"])("%s 조회는 고정된 인자와 독립 파이프만 사용한다", async account => {
    const spawnChild = launcher("normal");
    const result = await runAccountSheet(["--account", account], { spawnChild });
    expect(result).toMatchObject({ exitCode: 0, output: { account, childExitCode: 0, verification,
      data: { totals: { totalValue: 140, investedCost: 120, profitLoss: 20, cashBalance: 20, profitRate: 16.67, cashWeightPct: 14.28571429 } } } });
    expect(spawnChild).toHaveBeenCalledExactlyOnceWith(process.execPath, [reader, "--account", account], {
      shell: false, env: {}, stdio: ["ignore", "pipe", "pipe"],
    });
    const child = spawnChild.mock.results[0].value;
    expect(child.exitCode).toBe(0);
    expect(child.stdout.closed && child.stderr.closed).toBe(true);
  });

  it.each([["--verify-only", ...args], [...args, "--verify-only"]].map(argv => ({ argv })))(
    "검증 모드도 한 번 실행하되 금융 데이터와 검증 옵션을 전달하지 않는다 (%#)", async ({ argv }) => {
      const spawnChild = launcher("normal");
      expect(await runAccountSheet(argv, { spawnChild })).toEqual({ exitCode: 0, output: {
        status: "SUCCESS", account: "ISA", childExitCode: 0, verification,
      } });
      expect(spawnChild).toHaveBeenCalledTimes(1);
      expect(spawnChild.mock.calls[0][1]).toEqual([reader, ...args]);
    });

  it("UTF-8 문자가 청크 경계에 있어도 바이트 수집 후 해석한다", async () => {
    const result = await runAccountSheet(args, { spawnChild: launcher("split") });
    expect(result).toMatchObject({ exitCode: 0, output: { data: { accounts: [{ name: "합성계좌" }] } } });
  });

  it("stderr가 stdout 사이에 출력돼도 독립 수집하고 코드 2의 원문을 폐기한다", async () => {
    const spawnChild = launcher("review");
    const result = await runAccountSheet(args, { spawnChild });
    expect(result).toEqual({ exitCode: 2, output: {
      status: "NEEDS_REVIEW", account: "ISA", childExitCode: 2,
      verification: { ...verification, integrityStatus: "needs_review", warningCount: 1, missingCount: 1 },
      warningCodes: ["VALUE_MISMATCH"], missingReasons: ["missing"],
    } });
    expect(spawnChild).toHaveBeenCalledTimes(1);
  });

  it("NETWORK 진단은 자동 재시도나 승인 판단 없이 반환한다", async () => {
    const spawnChild = launcher("network");
    expect(await runAccountSheet(args, { spawnChild })).toMatchObject({
      exitCode: 1, output: { status: "READ_ERROR", account: "ISA", childExitCode: 1, diagnostic: { code: "NETWORK", network: "NO_HTTP" } },
    });
    expect(spawnChild).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["unknown", "EXIT_STATUS_MISMATCH"], ["empty", "INVALID_JSON"], ["signal", "CHILD_SIGNALED"],
    ["noisy", "UNEXPECTED_STDERR"], ["invalid", "INVALID_JSON"], ["streamError", "STREAM_ERROR"],
    ["truncated", "STREAM_ERROR"],
  ])(
    "비정상 종료와 스트림 실패를 안전하게 처리한다 (%s)", async (mode, reason) => {
      const spawnChild = launcher(mode);
      const result = await runAccountSheet(args, { spawnChild, limits: { graceMs: 50 } });
      expect(spawnChild).toHaveBeenCalledTimes(1);
      const child = spawnChild.mock.results[0].value;
      expect(result).toEqual(failure(reason, child.exitCode));
      expect(child.stdout.closed && child.stderr.closed).toBe(true);
      if (mode === "signal") expect(child.signalCode).toBe("SIGTERM");
    });

  it("실행 파일이 없거나 spawn 자체가 예외를 던져도 한 번만 시도한다", async () => {
    const missing = vi.fn(() => spawn(fixture + ".missing", [], { env: {}, stdio: ["ignore", "pipe", "pipe"] }));
    const throwing = vi.fn(() => { throw new Error("SECRET"); });
    for (const spawnChild of [missing, throwing]) {
      expect(await runAccountSheet(args, { spawnChild })).toEqual(failure("SPAWN_FAILED"));
      expect(spawnChild).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    { mode: "hang", limits: { timeoutMs: 500 } },
    { mode: "overflowOut", limits: { stdoutBytes: 32, timeoutMs: 3000 } },
    { mode: "overflowErr", limits: { stderrBytes: 32, timeoutMs: 3000 } },
  ])("$mode 제한 초과 후 SIGTERM을 무시하면 강제 종료와 파이프 정리까지 기다린다", async ({ mode, limits }) => {
    const spawnChild = launcher(mode);
    const pending = runAccountSheet(args, { spawnChild, limits: { ...limits, graceMs: 80 } });
    const child = spawnChild.mock.results[0].value;
    const kill = vi.spyOn(child, "kill");
    try {
      const reasons = { hang: "TIMEOUT", overflowOut: "STDOUT_LIMIT_EXCEEDED", overflowErr: "STDERR_LIMIT_EXCEEDED" };
      expect(await pending).toEqual(failure(reasons[mode as keyof typeof reasons]));
      expect(spawnChild).toHaveBeenCalledTimes(1);
      expect(kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]]);
      expect(child.signalCode).toBe("SIGKILL");
      expect(child.stdout.closed && child.stderr.closed).toBe(true);
    } finally {
      if (child.exitCode === null && !child.signalCode) child.kill("SIGKILL");
    }
  });

  it("SIGTERM으로 종료한 프로세스에는 SIGKILL을 보내지 않는다", async () => {
    const spawnChild = launcher("cooperative");
    const pending = runAccountSheet(args, { spawnChild, limits: { stderrBytes: 2, timeoutMs: 3000 } });
    const child = spawnChild.mock.results[0].value;
    const kill = vi.spyOn(child, "kill");
    expect(await pending).toEqual(failure("STDERR_LIMIT_EXCEEDED"));
    expect(kill.mock.calls).toEqual([["SIGTERM"]]);
    expect(child.signalCode).toBe("SIGTERM");
  });

  it("문자가 아닌 실제 바이트 수로 상한을 판정한다", async () => {
    const stdoutBytes = Buffer.byteLength(JSON.stringify(fixtureReport()) + "\n");
    expect((await runAccountSheet(args, { spawnChild: launcher("normal"), limits: { stdoutBytes } })).exitCode).toBe(0);
    const spawnChild = launcher("normal");
    const result = await runAccountSheet(args, { spawnChild, limits: { stdoutBytes: stdoutBytes - 1 } });
    expect(result).toEqual(failure("STDOUT_LIMIT_EXCEEDED", spawnChild.mock.results[0].value.exitCode));
  });

  it("내부 주입으로도 상한을 높이거나 비활성화할 수 없다", async () => {
    const spawnChild = launcher("normal");
    for (const limits of [{ timeoutMs: 120001 }, { stdoutBytes: 16777217 }, { stderrBytes: 65537 }, { timeoutMs: 0 }, { finalWaitMs: 1001 }, { graceMs: 1001 }]) {
      expect(await runAccountSheet(args, { spawnChild, limits })).toEqual(failure("INVALID_ARGUMENTS"));
    }
    expect(spawnChild).not.toHaveBeenCalled();
  });
});

describe("운영 CLI 진입점", () => {
  it.each([
    [], ["--verify-only"], ["--account"], ["--account", "isa"], ["--account", "IRA"],
    ["--account=ISA"], [...args, ...args], [...args, "--account", "DC"],
    [...args, "--verify-only", "--verify-only"], [...args, "--help"], [...args, "--fixture", fixture],
    [...args, "--script", fixture], [...args, "--exec", process.execPath], [...args, "--shell"], [...args, "--timeout", "0"],
  ].map(argv => ({ argv })))("잘못된 인자를 실행 전에 거부한다 (%#)", async ({ argv }) => {
    const spawnChild = launcher("normal");
    expect(await runAccountSheet(argv, { spawnChild })).toEqual(failure("INVALID_ARGUMENTS", null, null));
    expect(spawnChild).not.toHaveBeenCalled();
  });

  it("잘못된 인자에 stdout JSON 한 줄, 빈 stderr, 종료 코드 3을 반환한다", () => {
    const result = spawnSync(process.execPath, [runner, "--account", "SECRET"], { encoding: "utf8", env: {} });
    expect(result.status).toBe(3);
    expect(result.stderr).toBe("");
    expect(result.stdout).toBe(JSON.stringify(failure("INVALID_ARGUMENTS", null, null).output) + "\n");
  });
});

describe("실행 환경 경계", () => {
  it("인증 경로와 대상 설정만 합성 자식에서 확인되고 다른 표식은 어느 출력에도 남지 않는다", async () => {
    const spawnChild = launcher("environment");
    try {
      vi.stubEnv("GOOGLE_APPLICATION_CREDENTIALS", "synthetic.json");
      vi.stubEnv("GOOGLE_ASSET_SPREADSHEET_ID", "synthetic-target");
      for (const name of ["HOME", "DB_PASSWORD", "NODE_PATH", "DEBUG", "GOOGLE_CLOUD_UNIVERSE_DOMAIN", "GOOGLE_API_KEY"]) {
        vi.stubEnv(name, "DO_NOT_FORWARD");
      }
      const result = await runAccountSheet([...args, "--verify-only"], { spawnChild });
      expect(result).toEqual({ exitCode: 0, output: {
        status: "SUCCESS", account: "ISA", childExitCode: 0, verification,
      } });
      expect(spawnChild.mock.calls[0][2].env).toEqual({
        GOOGLE_APPLICATION_CREDENTIALS: "synthetic.json", GOOGLE_ASSET_SPREADSHEET_ID: "synthetic-target",
      });
      expect(JSON.stringify([result, spawnChild.mock.calls])).not.toContain("DO_NOT_FORWARD");
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it.each(["NODE_DEBUG", "NODE_DEBUG_NATIVE", "NODE_OPTIONS", "NODE_V8_COVERAGE", "NODE_EXTRA_CA_CERTS",
    "NODE_TLS_REJECT_UNAUTHORIZED", "HTTPS_PROXY", "http_proxy", "SSL_CERT_FILE"])(
    "%s 설정은 실행 전에 원문 없이 거부한다", async name => {
      const spawnChild = launcher("normal");
      try {
        vi.stubEnv(name, name === "NODE_TLS_REJECT_UNAUTHORIZED" ? "0" : "DO_NOT_FORWARD");
        expect(await runAccountSheet(args, { spawnChild })).toEqual(failure("UNSAFE_ENVIRONMENT"));
        expect(spawnChild).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllEnvs();
      }
    });

  it.each(["--inspect", "--require=synthetic", "--import=synthetic", "--trace-warnings", "--loader=synthetic"])(
    "부모 실행 옵션 %s을 탐지한다", async option => {
      const original = process.execArgv;
      const spawnChild = launcher("normal");
      try {
        process.execArgv = [option];
        expect(await runAccountSheet(args, { spawnChild })).toEqual(failure("UNSAFE_ENVIRONMENT"));
        expect(spawnChild).not.toHaveBeenCalled();
      } finally {
        process.execArgv = original;
      }
    });
});

function simulatedChild() {
  return Object.assign(new EventEmitter(), {
    stdout: new PassThrough(), stderr: new PassThrough(), pid: 123, exitCode: null, signalCode: null,
    kill: vi.fn((signal: string) => Boolean(signal)), unref: vi.fn(),
  });
}

describe("종료 확인 기한과 자원 정리", () => {
  it.each(["false", "throw", "error", "accepted"])("close가 없고 두 신호의 결과가 %s인 경우", async mode => {
    vi.useFakeTimers();
    try {
      const child = simulatedChild();
      child.kill.mockImplementation(() => {
        if (mode === "throw") throw new Error("DO_NOT_FORWARD");
        if (mode === "error") child.emit("error", new Error("DO_NOT_FORWARD"));
        return mode === "accepted";
      });
      const complete = vi.fn();
      const pending = runAccountSheet(args, { spawnChild: () => child as unknown as ChildProcess }).then(complete);
      await vi.advanceTimersByTimeAsync(119999);
      expect(child.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(child.kill.mock.calls).toEqual([["SIGTERM"]]);
      child.stdout.emit("error", new Error("DO_NOT_FORWARD"));
      await vi.advanceTimersByTimeAsync(1000);
      expect(child.kill.mock.calls).toEqual([["SIGTERM"], ["SIGKILL"]]);
      expect(child.stdout.destroyed && child.stderr.destroyed).toBe(mode !== "accepted");
      await vi.advanceTimersByTimeAsync(999);
      expect(complete).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      await pending;
      expect(complete).toHaveBeenCalledExactlyOnceWith(failure("TIMEOUT", null, "ISA", true));
      expect(vi.getTimerCount()).toBe(0);
      expect(child.unref).toHaveBeenCalledTimes(1);
      for (const stream of [child.stdout, child.stderr]) {
        expect(stream.destroyed).toBe(true);
        expect(stream.listenerCount("data")).toBe(0);
        expect(stream.listenerCount("error")).toBe(0);
        expect(stream.listenerCount("close")).toBe(0);
      }
      expect(child.listenerCount("exit")).toBe(0);
      child.emit("error", new Error("DO_NOT_FORWARD"));
      child.emit("exit", 9, null);
      child.emit("close", 9, null);
      expect(child.eventNames()).toEqual([]);
      expect(complete).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("상한 초과 후의 스트림 오류·늦은 종료에도 최초 코드와 종료 미확인 상태를 보존한다", async () => {
    const child = simulatedChild();
    const pending = runAccountSheet(args, {
      spawnChild: () => child as unknown as ChildProcess,
      limits: { stdoutBytes: 2, graceMs: 5, finalWaitMs: 5 },
    });
    child.stdout.write(Buffer.from("한"));
    child.stderr.emit("error", new Error("DO_NOT_FORWARD"));
    expect(await pending).toEqual(failure("STDOUT_LIMIT_EXCEEDED", null, "ISA", true));
    child.emit("close", 0, null);
    expect(child.eventNames()).toEqual([]);
  });

  it("exit만 관측하면 종료 코드는 보존하고 파이프 완료 전에는 성공하지 않는다", async () => {
    const child = simulatedChild();
    const pending = runAccountSheet(args, {
      spawnChild: () => child as unknown as ChildProcess,
      limits: { timeoutMs: 10, graceMs: 5, finalWaitMs: 5 },
    });
    child.emit("exit", 0, null);
    expect(await pending).toEqual(failure("TIMEOUT", 0));
    expect(child.kill).not.toHaveBeenCalled();
    child.emit("close", 0, null);
  });

  it("종료 증거가 없는 close를 정상 종료로 처리하지 않는다", async () => {
    const child = simulatedChild();
    const pending = runAccountSheet(args, { spawnChild: () => child as unknown as ChildProcess });
    child.stdout.end();
    child.stderr.end();
    await Promise.all([child.stdout, child.stderr].map(s => new Promise(resolve => s.once("end", resolve))));
    child.emit("close", null, null);
    expect(await pending).toEqual(failure("TERMINATION_UNCONFIRMED", null, "ISA", true));
  });

  it("단조 시계는 검증 전에 자식 실행에 걸린 시간도 포함한다", async () => {
    const result = await runAccountSheet([...args, "--verify-only"], { spawnChild: launcher("split") });
    expect(result.exitCode).toBe(0);
    expect(result.output.verification.elapsedMs).toBeGreaterThanOrEqual(15);
    expect(Number.isSafeInteger(result.output.verification.elapsedMs)).toBe(true);
  });
});
