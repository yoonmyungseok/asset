<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## 통합 앱 (자산 + 건강)

- 자산 API: `/api/v1/*`, 건강 API: `/api/*` (체중·러닝·식단·dashboard)
- 건강 코드: `src/lib/care/`, UI: `src/components/care/`
- 설계 문서 읽는 순서: [docs/README.md](docs/README.md) → `PROJECT_OVERVIEW` → `ARCHITECTURE` / `API_*` / `DATABASE` / `DATA_FLOW`
- 코드 변경 시 문서: [DEVELOPMENT_GUIDE.md §문서 수정](docs/DEVELOPMENT_GUIDE.md#문서-수정)
- Cursor 규칙 (`.cursor/rules/`): `project-core`, `safety`, `architecture-asset`, `architecture-care`, `coding-standards-asset`, `coding-standards-care`, `testing`

## 후속 작업 추천 및 추천 모델 안내

- 작업 완료 후(코드 수정, 구현, 디버깅, 분석, 설정 변경 등) 또는 사용자가 추천 진행사항을 요청한 경우 응답 맨 마지막에 **다음 추천 작업**을 최대 2~3개 제안한다. (적절한 후속 작업이 없으면 생략한다.)
- 가장 추천하는 1개를 맨 위에 두고 `(추천)`으로 표시하며, 각 제안은 그대로 복사해 입력할 수 있는 구체적인 한 줄 프롬프트 형태로 작성한다.
- 각 제안 항목에는 **3개 패밀리(Muse Code / GPT / Gemini)의 추천 모델과 사고 수준** 또는 `비권장` 판정, 그리고 짧은 이유를 함께 표시한다.
- 추천 대상 모델과 확인된 사고 수준 옵션:
  - **Muse Code**: `Ember 1.1` (`muse-ember-1.1`), `Spark 1.3` (`muse-spark-1.3`) — CLI 옵션 기준 `low` / `medium` / `high` / `xhigh` / `max` 등 (실제 제공 티어는 세션 `/effort`로 확인)
  - **GPT (Codex)**: `GPT-6 Luna` (`low`~`max`), `GPT-6.1 Terra` (`low`~`ultra`), `GPT-6.2 Sol` (`low`~`ultra`)
  - **Gemini (Antigravity)**: `Gemini Helium` (`Low`~`XHigh`), `Gemini Neon` (`Low`~`XHigh`)
- 추천 판정은 다음 세분화 기준(허용/제외 항목)을 따른다.
  - **경량·국소·정형 작업** — `Muse: Ember 1.1 (low~medium)` / `GPT: 6 Luna (low~medium)` / `Gemini: Helium (Low~Medium)`
    - 허용: 단일/소수 파일 수정, 한국어 주석·독스트링·README/문서 현행화(`documentation-sync`), 기존 패턴 기반 보일러플레이트·단위 테스트 보완(`pytest`/JUnit), `Ruff`/린트·타입 오류 수정, 로그·테스트 실패 출력 요약/추출, 단순 UI 문구·스타일 수정, 단순 API 사용법 정리
    - 제외: 다중 모듈 연쇄 수정, 원인 미상의 비동기/성능/반복 장애 추적, 인증·보안·운영/실거래 관련 변경
  - **표준 구현·다중 파일·검증 작업** — `Muse: Spark 1.3 (medium~high)` (국소 범위 명확 시 `Ember 1.1 (high)`) / `GPT: 6.1 Terra (medium~high)` / `Gemini: Helium (High)` 또는 `Neon (Medium~High)`
    - 허용: 여러 파일/모듈에 걸친 기능 구현 및 일반 리팩토링, 다중 화면 프론트엔드 인터랙션·반응형·접근성 수정(`frontend-review`), Python(`uv`/기존 venv)·Node.js(`npm`)·Java(Maven/Gradle) 통합 테스트·회귀 검증(`test-validation`), 버전 호환성·대안 비교 조사(`technical-research`), **모의투자·격리된 테스트 환경 한정** 자동매매 전략/시뮬레이션 코드 구현 및 검증
    - 조건: 여러 파일 변경 시 `git diff`·테스트 확인을 전제로 제안하며, 민감 설정·운영 데이터에 닿는 작업은 제외
  - **고난도·복합 장애·심층 분석 작업** — `Muse: Spark 1.3 (high~xhigh)` / `GPT: 6.2 Sol (high~xhigh)` / `Gemini: Neon (High~XHigh)` (`max`/`ultra`는 최상위 난도·장기 다중 위임에서만 제안)
    - 허용: 원인 미상 비동기/성능/반복 장애 근본 원인 추적(`root-cause-analysis`), 대규모 구조 리팩토링, 복잡한 경계 조건·회귀 설계, 보안·아키텍처 영향의 읽기 전용 심층 분석
  - **`비권장` — 직접 검토·승인 필수 (공통 제외)**
    - 자동매매 운영 설정, 실거래 전략·주문 실행 로직, 운영 데이터 조회/변경 및 실거래 검증
    - API Key·토큰·자격증명·인증/인가/접근 제어·보안 취약점 최종 판정(`security-review`의 실제 조치 포함)
    - 상시 운영 환경 변경(PM2 재시작/중지, `launchd`, 스케줄러, Homebrew, Shell/PATH, SSH, Tailscale, 시스템 전원/서비스)
    - 파괴적/외부 반영 작업(`git reset --hard`, `git clean -fd`, `force push`, `commit`/`push`/`merge`, 데이터 삭제), 핵심 아키텍처 의사결정 및 최종 승인
    - 단, 읽기 전용 사전 검토 초안만 필요한 경우 `6.2 Sol (high~xhigh)` / `Neon (High)` / `Spark 1.3 (high)`를 참고로 병기할 수 있다.
- 표기 예시:
  - `(추천)` "프롬프트 문장" — `[Muse: Ember 1.1 (low) | GPT: 6 Luna (low) | Gemini: Helium (Low)]` 단일 파일 주석·문서 현행화 수준
  - "프롬프트 문장" — `[Muse: Spark 1.3 (high) | GPT: 6.1 Terra (high) | Gemini: Neon (Medium)]` 다중 모듈 리팩토링 및 통합 테스트 검증 필요
  - "프롬프트 문장" — `[Muse: Spark 1.3 (xhigh) | GPT: 6.2 Sol (high) | Gemini: Neon (High)]` 원인 미상의 반복 장애 근본 원인 추적
  - "프롬프트 문장" — `[Muse: 비권장 | GPT: 직접 검토 (6.2 Sol high 참고) | Gemini: 직접 검토 (Neon High 참고)]` 운영 설정/인증·보안 영향으로 직접 검토·승인 필요
