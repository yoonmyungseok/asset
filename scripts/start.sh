#!/bin/bash
set -e

# 환경 변수 및 PATH 설정
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"

FORCE=0
for arg in "$@"; do
    case "$arg" in
        --force|-f) FORCE=1 ;;
        -h|--help)
            echo "사용법: bash scripts/start.sh [--force]"
            echo "  기본: 포트 점유 중이면 종료하지 않고 실패한다."
            echo "  --force: 점유 프로세스를 SIGTERM으로 종료하고 최대 10초 대기한 뒤"
            echo "           그래도 남으면 SIGKILL한다. (PM2 관리 프로세스에는 사용 금지)"
            exit 0
            ;;
        *)
            echo "알 수 없는 옵션: $arg (bash scripts/start.sh --help 참조)" >&2
            exit 1
            ;;
    esac
done

# 빌드가 없으면 기존 서버를 종료하기 전에 실행을 중단합니다.
if [ ! -f .next/BUILD_ID ]; then
    echo "프로덕션 빌드가 없습니다. 먼저 npm run build를 실행하세요." >&2
    exit 1
fi

# 서버 실행 중 시작 차단: 묻지 않고 kill하면 다른 용도의 프로세스나
# PM2 관리 프로세스를 죽일 수 있다. 기본은 실패하고, --force 때만 종료한다.
# LSOF_BIN/NPM_BIN은 도구 위치 지정용(테스트 격리용)이며 기본값은 PATH 탐색이다.
PORT="${ASSET_PORT:-4000}"
LSOF_BIN="${LSOF_BIN:-lsof}"
# TCP LISTEN 소켓만 본다: -sTCP:LISTEN이 없으면 포트 4000을 향한
# ESTABLISHED 클라이언트 연결까지 점유로 잡혀 시작이 막히고,
# --force 때는 그 연결의 PID를 종료 대상으로 잘못 잡는다.
PID=$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)
if [ -n "$PID" ]; then
    if [ "$FORCE" -eq 0 ]; then
        echo "포트 ${PORT}이 이미 사용 중이라 서버를 시작하지 않습니다 (PID: $PID)." >&2
        echo "먼저 'bash scripts/stop.sh'로 서버를 종료하거나, 'bash scripts/start.sh --force'로 강제 재시작하세요." >&2
        exit 1
    fi
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Port $PORT is occupied by PID $PID. Force-restarting..." >> logs/start.log
    # shellcheck disable=SC2086: lsof는 점유 PID를 공백·개행 구분으로 여러 개 반환할 수 있다.
    kill $PID || true
    for _ in $(seq 1 10); do
        sleep 1
        if [ -z "$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)" ]; then
            break
        fi
    done
    REMAINING=$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)
    if [ -n "$REMAINING" ]; then
        echo "[$(date '+%Y-%m-%d %H:%M:%S')] PID $REMAINING did not exit, sending SIGKILL..." >> logs/start.log
        # shellcheck disable=SC2086: 위와 동일.
        kill -9 $REMAINING || true
    fi
fi

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Starting Asset Next.js server..." >> logs/start.log

# 빌드된 Next.js 프로덕션 서버 실행
exec "${NPM_BIN:-npm}" start
