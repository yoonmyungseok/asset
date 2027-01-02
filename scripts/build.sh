#!/bin/bash
set -e

# 환경 변수 및 PATH 설정
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"

# 직접 실행(./build.sh)해도 프로젝트의 prisma/next를 찾도록 로컬 .bin을 PATH 앞에 둔다.
# npm run build는 이미 .bin을 PATH에 넣지만, 직접 실행에서는 그렇지 않다.
export PATH="$DIR/node_modules/.bin:$PATH"

# 서버 실행 중 빌드 차단: 실행 중인 서버가 참조하는 .next 를 덮어쓰면
# 정적 파일(JS/CSS)이 500이 되어 화면이 멈춘다. (2027-01-02 장애 재발 방지)
PORT="${ASSET_PORT:-4000}"
LSOF_BIN="${LSOF_BIN:-lsof}"
# TCP LISTEN 소켓만 본다: -sTCP:LISTEN이 없으면 포트 4000을 향한
# ESTABLISHED 클라이언트 연결까지 점유로 잡혀 빌드가 잘못 차단된다.
PID=$("$LSOF_BIN" -t -iTCP:"$PORT" -sTCP:LISTEN || true)
if [ -n "$PID" ]; then
    echo "서버가 실행 중이라 빌드를 시작하지 않습니다 (포트 $PORT 점유 PID: $PID)." >&2
    echo "실행 중 서버의 .next를 덮어쓰면 정적 파일이 깨집니다. 먼저 'bash scripts/stop.sh'로 서버를 종료하세요." >&2
    exit 1
fi

prisma generate
next build
