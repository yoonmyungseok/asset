#!/bin/bash

# 환경 변수 및 PATH 설정
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

# LSOF_BIN은 도구 위치 지정용(테스트 격리용)이며 기본값은 PATH 탐색이다.
PORT="${ASSET_PORT:-4000}"
LSOF_BIN="${LSOF_BIN:-lsof}"
# TCP LISTEN 소켓만 본다: -sTCP:LISTEN이 없으면 포트 4000을 향한
# ESTABLISHED 클라이언트 연결의 PID까지 종료 대상으로 잡힌다.
PID=$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)

if [ -z "$PID" ]; then
    echo "No process running on port ${PORT}"
    exit 0
fi

# 먼저 우아하게 종료(SIGTERM)하고 최대 10초 대기한 뒤,
# 그래도 남아 있으면 SIGKILL한다. PID가 여러 개일 수 있어 unquoted로 둔다.
kill $PID || true
for _ in $(seq 1 10); do
    sleep 1
    if [ -z "$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)" ]; then
        break
    fi
done

REMAINING=$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)
if [ -n "$REMAINING" ]; then
    kill -9 $REMAINING || true
    echo "Stopped server on port ${PORT} (SIGKILL: $REMAINING)"
else
    echo "Stopped server on port ${PORT} (PID: $PID)"
fi
