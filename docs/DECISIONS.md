# 설계 결정

## 통합 앱 (자산 + 건강)

- **한 저장소·한 DB·한 dev 서버** (포트 4000).
- 건강 코드는 `src/lib/care/`, UI는 `src/components/care/`로 네임스페이스 격리.
- HTTP: 자산 `/api/v1/*`, 건강 `/api/*` — 경로·클라이언트·에러 헬퍼를 도메인별로 유지.
- 홈 `/`는 자산 대시보드와 건강 `CareDashboardSection`을 함께 표시.
- 건강 설정 UI는 `/settings/health` (자산 `/settings`와 분리).

## 자산: FastAPI 호환

- Next 전환 후에도 `/api/v1` 응답·`detail` 오류 형식 유지 ([MIGRATION.md](MIGRATION.md)).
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
- 더치페이 원거래 연결(2027-01-01 결정): `LedgerTransaction.linked_transaction_id` nullable self-FK(`onDelete: SetNull`, 1:N 허용)를 사용해 단일 카드/계좌 승인 원거래를 쪼개지 않고 정산 입금(`reimbursement_in`)만 연결한다. 월 귀속은 **원거래 귀속월 기준**, `summary`·`budgets`는 `basis=gross|net`(기본 `gross`) 토글, `linked_transaction_id IS NULL`인 기존 데이터는 현행 `max(0, in - out)` fallback 유지, 연말정산 카드 트래커는 결제 총액(`type=expense`) 기준을 유지한다. 상세는 [dutch_pay_linked_transaction_design.md](dutch_pay_linked_transaction_design.md) 참고.

## UI 데이터 로딩

- 자산: `src/lib/api/client.ts`.
- 건강: Client Component + `fetch('/api/...')` (Server Actions 미사용).

## Next.js 에이전트

- `AGENTS.md` 상단 블록은 `next dev`가 재생성할 수 있음 — 커밋 시 함께 두거나 재생성 허용.

## 문서

- 현재 구조: `docs/` (본 디렉터리, [README.md](README.md)).
- 역사: `docs/MIGRATION.md`, `migration-api-samples/` — **현행 앱 설명은 docs/README·PROJECT_OVERVIEW를 본다.**
- 에이전트 진입: `AGENTS.md` + `.cursor/rules/` — 상세 설계는 `docs/`에만 두고 rules에는 경계·경로만 유지.
- 코드 변경 시 문서 매트릭스: [DEVELOPMENT_GUIDE.md §문서 수정](DEVELOPMENT_GUIDE.md#문서-수정).
- API 표는 `src/app/api/**/route.ts`와 `API_V1` / `API_CARE`를 동기화한다 (`scripts/doc-audit.ts`로 목록 추출 가능).
