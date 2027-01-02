# 설계 결정

## 통합 앱 (자산 + 건강)

- **한 저장소·한 DB·한 dev 서버** (포트 4000).
- 건강 코드는 `src/lib/care/`, UI는 `src/components/care/`로 네임스페이스 격리.
- HTTP: 자산 `/api/v1/*`, 건강 `/api/*` — 경로·클라이언트·에러 헬퍼를 도메인별로 유지.
- 홈 `/`는 자산 대시보드와 건강 `CareDashboardSection`을 함께 표시.
- 건강 설정 UI는 `/settings/health` (자산 `/settings`와 분리).

## 자산: FastAPI 호환

- Next 전환 후에도 `/api/v1` 응답·`detail` 오류 형식 유지 [MIGRATION.md](archive/MIGRATION.md).
- 금액은 `Decimal` + API 문자열 직렬화.
- 서버 기동 시 `instrumentation.ts`에서 초기화 처리.

## 건강: self-care 계승

- REST Route Handler, 세션 없음, 한국어 오류 메시지.
- `UserSettings` 단일 행, Google Sheets는 서비스 계정 JWT.
- 러닝 타입 `excludeFromStats`로 집계 제외.

## 데이터베이스

- SQLite 단일 파일 (`data/asset.db`).
- Prisma **migrate** 워크플로 (`npm run db:migrate`).
- 자산·건강 모델은 스키마 한 파일, **FK로 묶지 않음**.
- 목표 비중 합계 100%(M4-2)는 목표가 설정된 활성 계좌 기준 — 미설정·비활성 계좌는 집계에서 제외한다.
- 점검 스킬 데이터 원천(M4-6, 2026-12-27 결정): 앱 DB로 단일화한다. 시트(`계좌_일별현황`)는 DB에서 내보낸 사본이라 열람용으로만 유지하고, 스킬은 DB/API를 직접 읽는다.
- 드리프트 위험자산(M4-3)은 보유 유형(`asset_class`) 기준으로 나눈다 — 안전자산(`deposit`·`bond_mixed`)과 예수금을 안전, 나머지를 위험으로 둔다. 438080 ACE 혼합50액티브는 우리은행 DC에서 안전자산으로 잡혀 `bond_mixed`로 분류한다 (사용자 확인 2026-12-27). 70% 초과 판단은 DC·IRP에만 적용하고 근거 수치를 함께 반환한다.
- 더치페이 원거래 연결(2027-01-01 결정): `LedgerTransaction.linked_transaction_id` nullable self-FK(`onDelete: SetNull`, 1:N 허용)를 사용해 단일 카드/계좌 승인 원거래를 쪼개지 않고 정산 입금(`reimbursement_in`)만 연결한다. 월 귀속은 **원거래 귀속월 기준**, `summary`·`budgets`는 `basis=gross|net`(기본 `gross`) 토글, `linked_transaction_id IS NULL`인 기존 데이터는 현행 `max(0, in - out)` fallback 유지, 연말정산 카드 트래커는 결제 총액(`type=expense`) 기준을 유지한다. 상세는 [dutch_pay_linked_transaction_design.md](archive/dutch_pay_linked_transaction_design.md) 참고.
- 모임통장 공동 체크카드(2027-01-02 결정): 모임통장 잔액은 추적하지 않고 본인 명의 모임카드 승인·소득공제만 기록하는 **A안**을 채택했다. `Card.is_group_card`(`debit` 전용, `linked_account_id: null` 허용·강제, 결제/수정/삭제 시 계좌 잔액 변동 생략)와 `LedgerTransaction.exclude_from_stats`(`expense` 전용, 모임카드 결제 시 기본 `true`·`account_id: null`·`is_fixed: false`)를 분리해 가계부 지출·예산·적자·대시보드·비상금 평균·AI 자산 보고서에서는 제외하되, 연말정산 카드 트래커와 홈택스 대사에는 포함하고 `excluded_stats_eligible_total`·`excluded_stats_eligible_count` 보조 지표로 구분한다. 지출 제외 거래와 더치페이 정산(`reimbursement_in`) 원거래 연결은 상호 차단(`400`/`409`)한다. 상세는 [group_card_tax_deduction_design.md](archive/group_card_tax_deduction_design.md) 참고.
- Prisma 7 업그레이드 및 SQLite 어댑터 설정(2027-01-01 결정): Prisma 8은 SQLite Early Access 및 마이그레이션 구조 전면 변경으로 보류하고 정식 안정 버전인 Prisma 7(`@7`)을 채택했다. `prisma.config.ts` + `provider = "prisma-client"`(`output = "../src/generated/prisma"`, Git·ESLint 제외) + ESM(`"type": "module"`) 구조로 전환하며, 기존 Prisma 6 SQLite DB(`data/asset.db`)의 정수 밀리초 `DateTime` 저장 형식과 호환을 유지하기 위해 `PrismaBetterSqlite3` 어댑터에 `{ timestampFormat: "unixepoch-ms" }`를 명시하고 `src/lib/db.ts`의 `createPrismaClient()` 팩토리로 일원화했다(`prisma/seed.ts`·`scripts/migrate-db.ts` 공용). 또한 `package.json`의 `overrides`로 `@prisma/adapter-better-sqlite3`의 `better-sqlite3` 의존성을 프로젝트 루트 `better-sqlite3@^13.0.3`(N-API prebuilt 내장)으로 단일화하고, `next.config.ts`의 `serverExternalPackages`에 `better-sqlite3`·`@prisma/adapter-better-sqlite3`를 등록해 중복 네이티브 모듈과 번들링 충돌을 방지했다.

## UI 데이터 로딩

- 자산: `src/lib/api/client.ts`.
- 건강: Client Component + `fetch('/api/...')` (Server Actions 미사용).

## Next.js 에이전트

- `AGENTS.md` 상단 블록은 `next dev`가 재생성할 수 있음 — 커밋 시 함께 두거나 재생성 허용.

## AI 자산 분석 (Gemini 무료 티어 비식별 파이프라인)

- **무료 티어 전용 다단계 폴백**: 결제 계정 미연동 전제, `GEMINI_MODELS` 기본 6종 체인(`gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`) → 로컬 Ollama(`qwen3.5:9b`, 루프백 강제) → 결정적 템플릿 순으로 폴백한다. `Google Search Grounding`은 기본 비활성화한다.
- **3중 비식별·Fail-Closed**: 화이트리스트 DTO, 유형+순번 별칭 치환(`DC_PENSION #1`, `신용카드 #1` 등), `assertSanitizedPayload`(계좌번호·주민번호·실명·금융사·키/토큰·적요/메모 차단)를 외부 전송 직전에 강제한다. `G0-1` 확정 정책에 따라 총급여는 원값, 보유 종목은 `symbol`/종목명 포함, 구독은 카테고리 월 합계만 전송한다.
- **단락 규칙 및 캐시**: `SanitizeViolationError`는 폴백 없이 즉시 차단하고, `401`/`403`·키 미설정은 나머지 Gemini 모델을 건너뛰고 즉시 로컬 폴백으로 전환한다. 동일 `(report_type, period_key, input_hash)`는 `data/ai-cache/` SHA-256 해시 캐시를 재사용한다.
- **전월 비교·보조 파서 경계**: 직전 캐시 요약(`prev_summary`)은 비식별 재검증 통과 시에만 포함하며 오염된 캐시는 제외한다. 공개 카드 혜택 파서(`src/lib/ai/card-benefit-parser.ts`, `scripts/parse-card-benefits.ts`)는 DB 무변경 초안 JSON 출력 전용이다. 모든 AI 출력은 참고용이며 고정 면책 문구를 포함한다. 상세는 [gemini_asset_analysis_plan.md](archive/gemini_asset_analysis_plan.md) 참고.

## 문서

- 현재 구조: `docs/` (본 디렉터리, [README.md](README.md)).
- 역사: `docs/archive/MIGRATION.md`, `docs/archive/migration-api-samples/` — **현행 앱 설명은 docs/README·PROJECT_OVERVIEW를 본다.**
- 에이전트 진입: `AGENTS.md` + `.cursor/rules/` — 상세 설계는 `docs/`에만 두고 rules에는 경계·경로만 유지.
- 코드 변경 시 문서 매트릭스: [DEVELOPMENT_GUIDE.md §문서 수정](DEVELOPMENT_GUIDE.md#문서-수정).
- API 표는 `src/app/api/**/route.ts`와 `API_V1` / `API_CARE`를 동기화한다 (`scripts/doc-audit.ts`로 목록 추출 가능).
