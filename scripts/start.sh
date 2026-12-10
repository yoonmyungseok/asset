#!/bin/bash
set -e

# 환경 변수 및 PATH 설정
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:$PATH"

DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$DIR"

# 빌드가 없으면 기존 서버를 종료하기 전에 실행을 중단합니다.
if [ ! -f .next/BUILD_ID ]; then
    echo "프로덕션 빌드가 없습니다. 먼저 npm run build를 실행하세요." >&2
    exit 1
fi

echo "[$(date '+%Y-%m-%d %H:%M:%S')] Starting Asset Next.js server..." >> logs/start.log

# 기존 4000 포트 점유 프로세스 정리
PID=$(lsof -ti :4000 || true)
if [ -n "$PID" ]; then
    echo "[$(date '+%Y-%m-%d %H:%M:%S')] Port 4000 is occupied by PID $PID. Killing..." >> logs/start.log
    kill -9 $PID || true
fi

# 빌드된 Next.js 프로덕션 서버 실행
exec npm start
