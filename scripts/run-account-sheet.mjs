import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { validateChildOutput, validationError } from "./account-sheet-contract.mjs";

const READER = fileURLToPath(new URL("./read-google-sheet.mjs", import.meta.url));
// 실측값이 아닌 초기 상한이다. CLI나 환경변수로 변경할 수 없다.
const LIMITS = Object.freeze({
  timeoutMs: 120_000, stdoutBytes: 16 * 1024 * 1024, stderrBytes: 64 * 1024,
  graceMs: 1000, finalWaitMs: 1000,
});

function parseArgs(args) {
  let account;
  let verifyOnly = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--account" && !account && ["ISA", "DC"].includes(args[i + 1])) account = args[++i];
    else if (args[i] === "--verify-only" && !verifyOnly) verifyOnly = true;
    else return null;
  }
  return account ? { account, verifyOnly } : null;
}

// 시작 전 로더·디버거의 동작을 되돌릴 수는 없다. 부모도 처음부터 env -i로 실행한다.
// 프록시나 별도 신뢰 저장소가 필요하면 우회 접속하지 않고 실행을 보류한다.
const UNSAFE_ENV = [
  "NODE_OPTIONS", "NODE_DEBUG", "NODE_DEBUG_NATIVE", "NODE_V8_COVERAGE", "NODE_INSPECT_RESUME_ON_START",
  "NODE_REDIRECT_WARNINGS", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "NODE_USE_SYSTEM_CA",
  "NODE_USE_ENV_PROXY", "SSL_CERT_FILE", "SSL_CERT_DIR", "SSLKEYLOGFILE", "OPENSSL_CONF",
  "HTTP_PROXY", "HTTPS_PROXY", "http_proxy", "https_proxy", "ALL_PROXY", "all_proxy",
  "DYLD_INSERT_LIBRARIES", "LD_PRELOAD",
];

function childEnvironment() {
  if (UNSAFE_ENV.some(key => process.env[key]) || process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") return null;
  // 격리 테스트 워커의 기본 모듈 해석 조건 외에 부모 실행 옵션을 허용하지 않는다.
  for (let i = 0; i < process.execArgv.length; i += 2) {
    if (process.execArgv[i] !== "--conditions" ||
        !["node", "module", "development", "production"].includes(process.execArgv[i + 1])) return null;
  }
  const env = Object.create(null);
  for (const key of ["GOOGLE_APPLICATION_CREDENTIALS", "GOOGLE_ASSET_SPREADSHEET_ID"]) {
    if (process.env[key] !== undefined) env[key] = process.env[key];
  }
  return env;
}

// 종료 미확인 핸들에서 늦게 발생하는 error가 부모를 중단시키지 않게 한다.
// 수집 클로저나 버퍼를 참조하지 않으며 실제 close가 오면 방어 리스너도 제거한다.
function ignoreLateError() {}
function guardUntilClose(handle) {
  handle.on("error", ignoreLateError);
  handle.once("close", () => handle.off("error", ignoreLateError));
}

/** exit 뒤 파이프가 남을 수 있다. 성공에는 close와 양쪽 EOF가 모두 필요하다. */
function collect(child, limits) {
  return new Promise(resolve => {
    const stdout = [];
    const stderr = [];
    const listeners = [];
    let failure;
    let done = false;
    let closed = false;
    let signal = null;
    let code = null;
    let force, finalWait;
    const deadline = setTimeout(() => fail("TIMEOUT"), limits.timeoutMs);

    function listen(handle, event, callback) {
      handle.on(event, callback);
      listeners.push(() => handle.off(event, callback));
    }
    function observe(exitCode, exitSignal) {
      if (exitSignal) signal = exitSignal;
      if (Number.isSafeInteger(exitCode) && exitCode >= 0 && child.pid != null) code = exitCode;
    }
    function exited() {
      observe(child.exitCode, child.signalCode);
      return code !== null || signal !== null;
    }
    function finish() {
      if (done) return;
      done = true;
      clearTimeout(deadline);
      clearTimeout(force);
      clearTimeout(finalWait);
      const unconfirmed = !exited() && child.pid != null;
      if (unconfirmed) failure ??= "TERMINATION_UNCONFIRMED";
      for (const remove of listeners) remove();
      if (!closed) guardUntilClose(child);
      if (!closed || unconfirmed) child.unref();
      for (const stream of [child.stdout, child.stderr]) {
        if (!stream || stream.closed) continue;
        guardUntilClose(stream);
        stream.destroy();
      }
      const buffers = failure ? {} : { stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) };
      stdout.length = stderr.length = 0;
      resolve({ failure, unconfirmed, code: signal ? null : code, ...buffers });
    }
    function stop(sig) {
      if (done || child.pid == null || exited()) return;
      let sent = false;
      try {
        sent = child.kill(sig);
      } catch {
        // false와 예외 모두 전달 실패다. true도 종료 증거가 아니다.
      }
      // 최종 신호도 전달되지 않으면 계속 출력하는 자식과의 파이프부터 끊는다.
      // 원래 실패를 보존하고 종료 확인 타이머는 그대로 둔다.
      if (!done && !sent && sig === "SIGKILL") {
        child.stdout?.destroy();
        child.stderr?.destroy();
      }
    }
    function fail(reason) {
      if (done || failure) return;
      failure = reason;
      clearTimeout(deadline);
      stdout.length = stderr.length = 0;
      // kill 도중 동기적으로 error/close가 발생해도 다음 타이머가 남지 않게 먼저 등록한다.
      force = setTimeout(() => {
        finalWait = setTimeout(finish, limits.finalWaitMs);
        stop("SIGKILL");
      }, limits.graceMs);
      stop("SIGTERM");
    }
    function capture(stream, chunks, limit, overflow) {
      if (!stream) return fail(child.pid == null ? "SPAWN_FAILED" : "STREAM_ERROR");
      let size = 0;
      listen(stream, "error", () => fail("STREAM_ERROR"));
      listen(stream, "close", () => { if (!stream.readableEnded) fail("STREAM_ERROR"); });
      listen(stream, "data", chunk => {
        if (failure || done) return;
        if (!Buffer.isBuffer(chunk)) return fail("STREAM_ERROR");
        if (chunk.length > limit - size) return fail(overflow);
        size += chunk.length;
        chunks.push(chunk);
      });
    }
    listen(child, "error", () => fail(child.pid == null ? "SPAWN_FAILED" : "STREAM_ERROR"));
    listen(child, "exit", (value, sig) => {
      observe(value, sig);
      if (sig) fail("CHILD_SIGNALED");
      else if (![0, 1, 2].includes(value)) fail("EXIT_STATUS_MISMATCH");
    });
    listen(child, "close", (value, sig) => {
      closed = true;
      observe(value, sig);
      if (child.pid == null) failure ??= "SPAWN_FAILED";
      if (signal) failure ??= "CHILD_SIGNALED";
      if (!child.stdout?.readableEnded || !child.stderr?.readableEnded) failure ??= "STREAM_ERROR";
      finish();
    });
    capture(child.stdout, stdout, limits.stdoutBytes, "STDOUT_LIMIT_EXCEEDED");
    capture(child.stderr, stderr, limits.stderrBytes, "STDERR_LIMIT_EXCEEDED");
  });
}

/**
 * 테스트에서만 spawn과 더 낮은 제한을 주입한다. 운영 진입점은 argv만 전달한다.
 * @typedef {import("node:child_process").SpawnOptionsWithStdioTuple<"ignore", "pipe", "pipe">} PipeOptions
 * @typedef {(exe: string, argv: string[], options: PipeOptions) => import("node:child_process").ChildProcess} Launcher
 * @param {string[]} args
 * @param {{spawnChild?: Launcher, limits?: Partial<Record<keyof typeof LIMITS, number>>}} [dependencies]
 */
export async function runAccountSheet(args, { spawnChild = spawn, limits = {} } = {}) {
  const started = performance.now();
  const options = Array.isArray(args) && parseArgs(args);
  if (!options) return validationError("INVALID_ARGUMENTS");
  const { account } = options;
  try {
    const bounds = { ...LIMITS, ...limits };
    for (const [key, max] of Object.entries(LIMITS)) {
      const value = bounds[key];
      if (!Number.isSafeInteger(value) || value <= 0 || value > max) return validationError("INVALID_ARGUMENTS", account);
    }
    const env = childEnvironment();
    if (!env) return validationError("UNSAFE_ENVIRONMENT", account);
    let child;
    try {
      child = spawnChild(process.execPath, [READER, "--account", account], {
        shell: false, stdio: ["ignore", "pipe", "pipe"], env,
      });
    } catch {
      return validationError("SPAWN_FAILED", account);
    }
    const collected = await collect(child, bounds);
    if (collected.failure) return validationError(collected.failure, account, collected.code, collected.unconfirmed);
    return validateChildOutput({ ...options, ...collected }, started);
  } catch {
    return validationError("INTERNAL_ERROR", account);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { exitCode, output } = await runAccountSheet(process.argv.slice(2));
  process.exitCode = exitCode;
  process.stdout.on("error", () => { process.exitCode = 3; });
  process.stdout.write(JSON.stringify(output) + "\n");
}
