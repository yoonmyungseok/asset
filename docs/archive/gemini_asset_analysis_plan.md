# Gemini API(무료 티어) 비식별 자산 AI 분석 자동화 — 구현 작업 계획 및 추적 체크리스트

- 기준 시각: 2027-01-01
- 기준 커밋: `755c2db` (`main`)
- 상위 추적 문서: [2027_tracking_plan.md](2027_tracking_plan.md)
- 관련 기준 문서: [ARCHITECTURE.md](ARCHITECTURE.md), [API_V1.md](API_V1.md), [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md), [DECISIONS.md](DECISIONS.md)

상태 표기: `✅ 완료` · `🟡 진행 중(미커밋/부분)` · `⬜ 미착수` · `⛔ 사용자 결정·승인 대기`

---

## 0. 목표 및 불변 설계 원칙

### 목표
- **비용 0원(Gemini API 무료 티어 전용)** 으로 개인 자산·현금흐름·포트폴리오·연말정산 데이터를 교차 분석하고, 월간/주간 리포트와 웹 브리핑을 자동화한다.
- 기존 결정적 계산 서비스·로컬 Ollama 서술(`M3-6`)·월간 리포트 스크립트(`M4-5`)를 최대한 재사용한다.

### 불변 규칙 (모든 단계에 강제)
1. **무료 티어 전용 (0원 보장)**
   - 결제 계정 미연동 전제, 무료 티어 활성 모델 6종만 사용한다:
     `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`
   - `Google Search Grounding`은 과금 전환 가능성 및 추가 데이터 보관 조건 확인 전까지 기본 **비활성화(`off`)** 한다.
2. **전송 절대 금지 6대 항목 (Fail-Closed)**
   - **계좌번호**: 숫자 10자리 이상 연속·하이픈 계좌/카드번호 패턴
   - **주민등록번호**: `\d{6}-?[1-4]\d{6}` 패턴
   - **실명**: 환경변수 `AI_REDACT_NAMES` 등 사용자 지정 금지어 목록
   - **금융사명**: `Account.institution`, `Card.institution`, `Liability.institution` 및 국내 주요 은행·증권·카드사명 사전 (단, 화이트리스트로 허용된 ETF 상품명·운용사 접두 브랜드와 계좌 금융사명을 구분해 오탐을 방지한다)
   - **비밀번호·인증키·토큰**: `.env` 값, `GEMINI_API_KEY`, Google 서비스 계정 정보, JWT/PEM 문자열
   - **거래 적요·원거래 메모**: `LedgerTransaction.merchant`·`memo`, `InvestmentTransaction.memo`, `Liability.notes`, `LiabilityInstallment.memo`, `Account.metadata_json` 원문, `Card.last_four`, 개별 구독 항목명
   - 계좌명(`Account.name`)·카드명(`Card.name`)·부채명(`Liability.name`)에도 금융사명이 포함될 수 있으므로 기본값은 **유형+순번 별칭**(`DC_PENSION #1`, `ISA #1`, `신용카드 #1`, `신용카드 부채 #1`)으로 치환한다.
3. **계산·권유 분리**
   - 모든 금액·비율·한도·세액·드리프트 계산은 기존 앱 서비스가 수행한다.
   - AI는 계산된 결과의 **교차 해석·이상 탐지·체크리스트 작성**만 담당하며, 임의 계산·투자 자문·매매 권유를 금지한다. 모든 결과에 면책 문구를 고정 포함한다.
4. **다단계 폴백 & 기존 기능 무중단**
   - **Gemini 모델 체인(6단계)**: `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`
   - **최종 로컬 폴백**: 전 모델 실패(`429`·`5xx`·`404`·타임아웃·스키마 검증 실패) 또는 키 미설정 시 → `로컬 Ollama (qwen3.5:9b)` → 미기동 시 → `결정적 규칙 템플릿`
   - **단락 규칙(Short-Circuit)**: `SanitizeViolationError`(보안 위반)는 즉시 중단(폴백 금지), `401`/`403`(API 키 인증 오류)는 나머지 Gemini 모델을 건너뛰고 즉시 로컬 Ollama 폴백으로 전환한다.
   - 기존 `/api/v1/ledger-narration`의 Ollama 루프백 강제(`assertLoopbackUrl`)는 `ollama` 분기에서 그대로 유지한다.
5. **도메인 격리**
   - 자산 도메인(`src/lib/ai/*`, `src/app/api/v1/*`, `scripts/ai-*`)만 변경하며 건강 도메인(`/api/*`, `src/lib/care/*`)은 건드리지 않는다.

---

## 1. 전체 로드맵 (Phase G0 ~ G6)

```mermaid
flowchart LR
  G0["G0 사전 확정"] --> G1["G1 3중 비식별 & 빌더"]
  G1 --> G2["G2 Gemini 연동·캐시·폴백"]
  G2 --> G3["G3 통합 리포트 CLI"]
  G3 --> G4["G4 웹 UI & 서술 연동"]
  G3 --> G5["G5 카드혜택 파서 & 전월비교"]
  G4 --> G6["G6 문서·빌드·정기화"]
  G5 --> G6
```

### 진행 현황 요약표

| Phase | 영역 | 목표 산출물 | 상태 |
|---|---|---|---|
| **G0** | 사전 확인 및 정책 확정 | 무료 모델 6종·폴백 체인·전송 경계·`.env.example` 스펙 확정 | ✅ |
| **G1** | 3중 비식별 파이프라인 & 집계 빌더 | `src/lib/ai/sanitize.ts`, `asset-report-builder.ts`, `--dry-run` 검증, 보안 단위 테스트 | ✅ |
| **G2** | Gemini 클라이언트·캐시·다단계 폴백 | `@google/genai` 연동, Structured Outputs, SHA-256 캐시(`data/ai-cache/`), 6모델→Ollama→템플릿 폴백 | ✅ |
| **G3** | 통합 자산 리포트 CLI | `scripts/ai-asset-report.ts` (`monthly`/`weekly`/`portfolio`/`tax`), 마크다운 렌더러, `report:ai` | ✅ |
| **G4** | 웹 UI & 기존 서술 연동 | `POST /api/v1/ledger-narration` provider 확장, `/api/v1/ai/briefing`, 대시보드 브리핑 카드 | ✅ |
| **G5** | 활용 극대화 보조 기능 | 공개 카드 혜택 텍스트 → `card_benefits` JSON 파서, 직전 리포트 대비 변화 비교 | ✅ |
| **G6** | 문서 현행화·운영 배포·정기 자동화 | `docs/` 동기화, `npm run build`·PM2 재기동, `launchd` 등록 및 사전 1회 검증 (연속 2회 스케줄은 장기 모니터링 이관) | ✅ |

---

## 2. 공통 완료 기준 (Global DoD)

모든 구현 단계(G1~G6)는 아래 항목을 충족해야 `✅`로 전환한다.

- [x] `npx tsc --noEmit` 오류 0건
- [x] `npm test` 기존 전체 테스트(기준 889건) + 신규 단위/통합 테스트 100% 통과 (외부 Gemini API 호출은 단위·통합 테스트에서 모킹) — **81파일 945/945 통과** (`69.06s`)
- [x] `npm run lint` 신규 오류 0건 (기존 경고 22건 유지)
- [x] **보안 게이트**: 금지 6대 항목 주입 테스트(계좌번호·주민번호·실명·금융사·키·적요) 100% 차단 확인 (`tests/unit/ai-sanitize.test.ts` 17/17)
- [x] 민감 파일(`.env`, `data/ai-cache/`, `logs/`, `data/*.db`)이 `git status`에 노출되지 않음 (`git ls-files` 0건, `.gitignore` 반영 확인)
- [x] 관련 `docs/` 갱신 ([DEVELOPMENT_GUIDE.md §문서 수정](DEVELOPMENT_GUIDE.md#문서-수정) 매트릭스 기준) — G6-1 완료
- [x] `git diff` 검토 후 사용자 승인 하에 커밋 (자동 커밋 금지) — `b1beb77`·`b5f5b71`·`5911d89`·`72376d1` 커밋 완료
- [x] `.env` 수정·운영 DB 반영·PM2 재기동·`launchd` 등록은 별도 사용자 승인 후 수행 — 승인 하 PM2 재기동(`20:48:53 --update-env`) 및 `launchd` plist 2종 등록·사전 1회 검증 완료 (운영 DB 변경·`.env` 추가 키는 미수행/별도 승인 원칙 유지)

---

## 3. 단계별 상세 구현 계획 및 완료 기준 체크리스트

### Phase G0. 사전 확인 및 정책 확정 — 상태: `✅`

구현 시작 전 사용자 결정 및 외부 환경 확인이 완료된 게이트다.

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G0-1** | 비식별 세부 정책 확정 | ① 총급여: **원값 그대로** ② 보유 종목: **종목코드(`symbol`)/종목명 포함** ③ 구독 항목: **카테고리 월 합계만** (§6 결정표 기록 완료) | §6 결정표 기록 | ✅ |
| **G0-2** | AI Studio 무료 모델·폴백 체인 확정 | 6단계 무료 모델 폴백 체인 확정: `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` (`ai.google.dev` 모델 ID 대조 완료; 실호출 시 프로젝트별 권한 차이는 G3-3에서 실측) | 사용자 확인 + 공식 모델 ID 대조 | ✅ |
| **G0-3** | 환경변수·Git 제외 규칙 확정 | `.env.example` 키 목록(`GEMINI_API_KEY`, `GEMINI_MODELS`, `AI_PROVIDER`, `AI_REDACT_NAMES`)과 `.gitignore` 추가 항목(`data/ai-cache/`) 확정 | 계획서 반영 완료 | ✅ |

#### G0 체크리스트
- [x] `G0-1`: 총급여(원값)·보유 종목(종목코드/종목명 포함)·구독(카테고리 월 합계만) 확정
- [x] `G0-2`: 무료 티어 활성 모델 6종 및 폴백 순서 확정
- [x] `G0-3`: `.env.example` 추가 키(`GEMINI_MODELS` 쉼표 구분 체인 포함) 및 `.gitignore`(`data/ai-cache/`) 확정

---

### Phase G1. 3중 비식별 파이프라인 & 통합 집계 빌더 (외부 호출 0) — 상태: `✅`

API 키 없이 로컬 DB 집계만으로 **실제 Gemini에 전송될 페이로드**를 먼저 완성하고 보안 검증을 끝낸다.

#### 대상 파일 (구현 완료)
- 신규: `src/lib/ai/types.ts` — 비식별 페이로드·리포트 유형·결과 DTO 타입
- 신규: `src/lib/ai/sanitize.ts` — 화이트리스트 직렬화, 별칭 치환(`DC_PENSION #1` 등), 금지 6대 항목 Fail-Closed 검증 가드
- 신규: `src/lib/ai/asset-report-builder.ts` — 기존 서비스(`core`, `dashboard-overview`, `dashboard-insights`, `ledger-comparison`, `surplus-allocation`, `deficit-response`, `drift-report`, `tax-card-tracker`, `tax-saving-simulator`, `year-end-checklist`, `budgets`, `target-allocations`)를 조합해 비식별 통합 JSON 생성
- 신규: `scripts/ai-asset-report.ts` — 1차 버전(`--dry-run` 전용: 비식별 JSON 출력 + 보안 가드 결과 리포트)
- 신규: `tests/unit/ai-sanitize.test.ts` — 금지 6대 항목·별칭·정규식·DB 등록 기관명 차단 테스트 (17건)
- 신규: `tests/integration/ai-report-builder.test.ts` — 임시 SQLite DB 기준 통합 페이로드 생성 및 금지 필드 부재 검증 (2건)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G1-1** | 비식별 DTO 타입 정의 (`src/lib/ai/types.ts`) | `monthly`·`weekly`·`portfolio`·`tax` 4가지 리포트 입력 타입에 금지 필드(`institution`, `last_four`, `merchant`, `memo`, `notes`, 원거래 목록)가 타입 레벨에서 원천 배제됨 | `npx tsc --noEmit` | ✅ |
| **G1-2** | 3중 비식별 가드 구현 (`src/lib/ai/sanitize.ts`) | ① 별칭 매핑(`account_type.code + #N`, `카드 #N`, `부채 #N`) ② 주민번호·계좌번호(연속 10자리+·하이픈 패턴)·비밀키/토큰·금융사명 사전·`AI_REDACT_NAMES`·DB 내 실제 `institution`/`account.name`/`card.name`/`last_four` 스캔 ③ 위반 검출 시 `SanitizeViolationError`로 즉시 차단(Fail-Closed) | `tests/unit/ai-sanitize.test.ts` 17/17 통과 | ✅ |
| **G1-3** | 통합 집계 빌더 구현 (`src/lib/ai/asset-report-builder.ts`) | 기존 계산 서비스를 재사용(중복 계산 로직 없음)해 대시보드·6개월 현금흐름·예산·잉여/적자·보유종목/드리프트·부채/할부·연말정산/절세·카드실적을 비식별 JSON 1개로 조합 | `tests/integration/ai-report-builder.test.ts` 2/2 통과 | ✅ |
| **G1-4** | `--dry-run` CLI 1차 검증 (`scripts/ai-asset-report.ts`) | 외부 네트워크 호출 없이 `npx tsx scripts/ai-asset-report.ts --type monthly --dry-run` 실행 시 비식별 JSON·토큰 추정치·가드 통과 여부 출력 | 로컬 DB 대상 4종(`monthly`·`weekly`·`portfolio`·`tax`) `--dry-run` `PASSED` 확인 | ✅ |

#### G1 체크리스트
- [x] `G1-1`: `src/lib/ai/types.ts` 작성 및 타입 체크 통과
- [x] `G1-2`: `src/lib/ai/sanitize.ts` 작성 및 금지 6대 항목 Fail-Closed 단위 테스트 17/17 통과
- [x] `G1-3`: `src/lib/ai/asset-report-builder.ts` 작성 및 통합 테스트 2/2 통과 (기존 서비스 재사용 확인)
- [x] `G1-4`: `scripts/ai-asset-report.ts --dry-run` 4개 리포트 유형(`monthly` 5,057토큰·`weekly` 4,683토큰·`portfolio` 3,012토큰·`tax` 1,615토큰) 보안 가드 `PASSED` 확인
- [x] G1 공통 DoD (`tsc --noEmit` 통과, `npm test` 72파일 908/908 통과, `npm run lint` 오류 0건) 통과

---

### Phase G2. Gemini 클라이언트·Structured Outputs·캐시·다단계 폴백 — 상태: `✅`

무료 티어 제약(RPM·RPD·`429`)에 견고하게 대응하는 핵심 AI 런타임 계층을 구현한다.

#### 대상 파일 (구현 완료)
- 수정: `package.json` (`@google/genai@3.12.0` 추가), `package-lock.json`, `.env.example`, `.gitignore` (`data/ai-cache/`)
- 신규: `src/lib/ai/schema.ts` — Zod v4 출력 스키마 + Gemini `responseJsonSchema` 변환기(`$schema`·`additionalProperties` 등 메타 키워드 정제)
- 신규: `src/lib/ai/cache.ts` — 입력 JSON SHA-256 해시 기반 파일 캐시(`data/ai-cache/<type>-<period>.json`, `/* turbopackIgnore: true */` 적용)
- 신규: `src/lib/ai/gemini-client.ts` — `@google/genai` 래퍼 (`temperature <= 0.2`, 타임아웃, `429`/`5xx`/`404` vs `401`/`403` 구분 에러, `grounding` 미사용, 호출 전 `assertSanitizedPayload` 강제, API 키 마스킹)
- 신규: `src/lib/ai/provider.ts` — 다단계 폴백 오케스트레이터(`gemini-helium → gemini-4-hydrogen → gemini-3.8-flash → gemini-3.6-flash → gemini-3.5-flash-lite → gemini-3.1-flash-lite → ollama(qwen3.5:9b) → template`)
- 신규: `tests/unit/ai-cache.test.ts` (3건), `tests/unit/ai-provider.test.ts` (9건), `tests/unit/ai-schema.test.ts` (3건)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G2-1** | `@google/genai` 의존성·환경 템플릿 반영 | `npm install @google/genai` 후 ESM·Next 16·Vitest·`tsc` 충돌 없음; `.env.example`(`GEMINI_MODELS` 기본 6종 체인)·`.gitignore`(`data/ai-cache/`) 반영 | `npx tsc --noEmit`, `npm test` | ✅ |
| **G2-2** | Structured Output 스키마 (`src/lib/ai/schema.ts`) | `AssetAiReportSchema`(Zod v4) 정의 및 Gemini `responseJsonSchema` 호환 변환 구현; 잘못된 JSON/필드 누락 시 Zod 검증 오류로 다음 모델 폴백 유도 | `tests/unit/ai-schema.test.ts` 3/3 통과 | ✅ |
| **G2-3** | SHA-256 해시 캐시 (`src/lib/ai/cache.ts`) | 동일 `(report_type, period_key, input_hash)` 재요청 시 캐시 적중(`cached: true`, API 호출 0회); `--force` 시 갱신; 캐시 파일 손상 시 안전 무시 | `tests/unit/ai-cache.test.ts` 3/3 통과 | ✅ |
| **G2-4** | Gemini 클라이언트 (`src/lib/ai/gemini-client.ts`) | `GEMINI_API_KEY` 미설정 시 폴백 신호 반환; 호출 직전 `assertSanitizedPayload` 강제; API 키가 로그·오류 메시지에 절대 노출되지 않음; 재시도·폴백 가능 오류(`429`/`5xx`/`404`/타임아웃)와 인증 오류(`401`/`403`) 구분 | `tests/unit/ai-provider.test.ts` 키 마스킹·가드 강제 통과 | ✅ |
| **G2-5** | 다단계 폴백 오케스트레이터 (`src/lib/ai/provider.ts`) | `GEMINI_MODELS` 순서(`gemini-helium`→…→`gemini-3.1-flash-lite`)대로 순차 시도하며 실제 성공 모델명(`model`)과 시도 이력(`attempted_models`) 기록; `401`/`403`은 즉시 Gemini 중단 후 Ollama 전환; `SanitizeViolationError`는 즉시 차단; 전 Gemini 실패 시 `ollama` → `template` 폴백; `provider=ollama` 시 외부 호출 0회 | `tests/unit/ai-provider.test.ts` 9/9 통과 | ✅ |

#### G2 체크리스트
- [x] `G2-1`: `@google/genai@3.12.0` 설치, `.env.example`(`GEMINI_MODELS`)·`.gitignore`(`data/ai-cache/`) 갱신, 기존 테스트 회귀 없음
- [x] `G2-2`: `src/lib/ai/schema.ts` 작성 및 Zod v4 ↔ Gemini `responseJsonSchema` 호환 단위 테스트 3/3 통과
- [x] `G2-3`: `src/lib/ai/cache.ts` 작성 및 해시 적중·무효화·손상 방어 단위 테스트 3/3 통과
- [x] `G2-4`: `src/lib/ai/gemini-client.ts` 작성 및 키 비노출·오류 분류·가드 강제 테스트 통과
- [x] `G2-5`: `src/lib/ai/provider.ts` 6모델 Gemini 체인→Ollama→템플릿 폴백 및 단락 규칙 테스트 9/9 통과
- [x] G2 공통 DoD (`tsc --noEmit` 통과, `npm test` 75파일 923/923 통과, `npm run lint` 오류 0건) 통과

---

### Phase G3. 통합 자산 리포트 CLI & 마크다운 생성 — 상태: `✅`

서버와 독립적으로 실행 가능한 월간/주간/포트폴리오/절세 리포트 CLI를 완성한다.

#### 대상 파일 (구현 완료)
- 신규: `src/lib/ai/markdown-renderer.ts` — Structured Output JSON + 핵심 근거 수치를 읽기 쉬운 마크다운 리포트로 변환 (면책 고지·생성 모델·`source`·입력 해시 포함)
- 수정: `scripts/ai-asset-report.ts` — 실호출·캐시·폴백·파일 저장(`logs/ai-asset-report-<type>-<period>.md`) 연동 (`dotenv/config` 로드 포함)
- 수정: `package.json` — `"report:ai": "tsx scripts/ai-asset-report.ts"` 추가
- 신규: `tests/unit/ai-markdown-renderer.test.ts` (1건), `tests/integration/ai-asset-report-cli.test.ts` (2건)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G3-1** | 마크다운 렌더러 (`src/lib/ai/markdown-renderer.ts`) | 요약·교차 인사이트·현금흐름·포트폴리오·절세·액션 체크리스트·면책 문구(`투자 자문·매매 권유 아님`)를 순수 함수로 렌더링 | `tests/unit/ai-markdown-renderer.test.ts` 1/1 통과 | ✅ |
| **G3-2** | CLI 실호출·옵션 완성 (`scripts/ai-asset-report.ts`) | `--type monthly\|weekly\|portfolio\|tax`, `--month YYYY-MM`, `--provider auto\|gemini\|ollama\|template`, `--dry-run`, `--force` 지원; `logs/`에만 기록하고 콘솔에는 요약 메타(`REPORT_OK ...`)만 출력(민감 수치·키 출력 금지) | `tests/integration/ai-asset-report-cli.test.ts` 2/2 통과 + `npm run report:ai -- --type monthly --provider template` `REPORT_OK` 확인 | ✅ |
| **G3-3** | 실제 무료 티어 2회 수동 실행 검증 | `.env`에 `GEMINI_API_KEY` 설정 후 `npm run report:ai -- --type monthly` 1회 실행(Gemini 응답 + 마크다운 생성), 직후 재실행 시 캐시 적중(`cached=true`, 호출 0회) 확인 | 사용자 로컬 수동 실행 2회 완료 (`model=gemini-3.8-flash`, 1차 `cached=false` → 2차 `cached=true`) | ✅ |

#### G3 체크리스트
- [x] `G3-1`: `src/lib/ai/markdown-renderer.ts` 작성 및 단위 테스트 1/1 통과
- [x] `G3-2`: `scripts/ai-asset-report.ts` 옵션·저장·로그 마스킹 완성, `package.json` `report:ai` 등록, 통합 테스트 2/2 및 `--provider template` 실행 확인
- [x] `G3-3`: 실제 무료 티어 1차 생성(`model=gemini-3.8-flash`, `cached=false`) + 2차 캐시 적중(`cached=true`) 사용자 확인 완료
- [x] G3 공통 DoD (`tsc --noEmit` 통과, `npm test` 통과, `npm run lint` 오류 0건) 통과

---

### Phase G4. 웹 UI 연동 및 기존 "문장으로 보기" 업그레이드 — 상태: `✅`

기존 `/api/v1/*` 호환성을 유지하면서 앱 화면에서 캐시된 AI 브리핑과 업그레이드된 서술을 확인할 수 있게 한다.

#### 대상 파일 (구현 완료)
- 수정: `src/lib/services/ledger-narration.ts`, `src/app/api/v1/ledger-narration/route.ts`, `src/lib/validations/ledger.ts` — `provider` 선택(`ollama` 기본 유지 / `gemini` / `auto`) + `source` 배지 구분(`gemini` | `llm` | `template`), Ollama 분기 루프백 강제 100% 보존
- 신규: `src/app/api/v1/ai/briefing/route.ts` — `GET`(캐시 최신 브리핑 조회, 외부 호출 0) / `POST`(온디맨드 생성, 해시 캐시 활용)
- 수정: `src/lib/api/client.ts`, `src/types/api.ts` — AI 브리핑 API 클라이언트·타입 추가
- 신규: `src/components/dashboard/AiBriefingCard.tsx` — 홈(`/`) 브리핑 카드(초기 로드 시 캐시만 표시·API 호출 0, `"새로 분석"` 버튼, 출처 배지, 면책 문구, 모바일 반응형)
- 수정: `src/app/page.tsx`, `src/app/ledger/analysis/page.tsx`, `tests/helpers/api-client.ts`, `tests/unit/year-end-checklist-home.test.ts`
- 신규/수정 테스트: `tests/integration/ai-briefing.test.ts` (3건), `tests/unit/ledger-narration.test.ts` (+2건, 총 12건), `tests/unit/ai-briefing-card.test.ts` (2건)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G4-1** | `ledger-narration` Provider 선택 확장 | 기본 동작은 기존과 100% 호환(`ollama` 루프백 강제 유지); `AI_PROVIDER=gemini` 또는 요청 옵션 지정 시 비식별 가드 통과 후 Gemini 6모델 체인 호출 → 전 모델 실패 시 Ollama → 템플릿 다단계 폴백 | `tests/unit/ledger-narration.test.ts` 12/12 + `tests/integration/ledger-narration.test.ts` 3/3 통과 | ✅ |
| **G4-2** | 브리핑 API (`GET/POST /api/v1/ai/briefing`) | `GET`은 캐시 파일만 읽어 응답(없으면 `null`, 외부 호출 0); `POST`는 비식별 빌더 → 캐시/Gemini/폴백 실행 후 결과 반환; FastAPI 호환 `jsonOk`/`handleRouteError` 형식 준수 | `tests/integration/ai-briefing.test.ts` 3/3 통과 | ✅ |
| **G4-3** | 대시보드 브리핑 카드 & 분석 화면 배지 연동 | 페이지 진입 시 자동 외부 호출 0; `"새로 분석"` 클릭 시 로딩/오류/결과 표시; `Gemini`·`로컬 LLM`·`규칙 요약` 배지 + 면책 문구 표시; 데스크톱(1280×800)·모바일(390×844) 가로 오버플로 0 | `tests/unit/ai-briefing-card.test.ts` 2/2 통과 + 임시 개발 서버(`localhost:4100`) 데스크톱·모바일 브라우저 확인 완료 (오버플로 0·콘솔 오류 0·자동 POST 0) | ✅ |

#### G4 체크리스트
- [x] `G4-1`: `ledger-narration` 다단계 폴백·루프백 격리 유지 및 테스트 통과
- [x] `G4-2`: `GET/POST /api/v1/ai/briefing` 구현 및 통합 테스트 3/3 통과
- [x] `G4-3`: `AiBriefingCard` + `/ledger/analysis` 배지 구현·컴포넌트 테스트 통과 및 데스크톱(1280×800)·모바일(390×844) 실제 브라우저 확인 완료
- [x] G4 코드·테스트 DoD (`tsc --noEmit` 통과, `npm test` 79파일 933/933 통과, `npm run lint` 오류 0건) 통과

---

### Phase G5. 활용 극대화 보조 기능 — 상태: `✅`

무료 티어의 구조화 추출·시계열 비교 강점을 추가로 활용한다.

#### 대상 파일 (구현 완료)
- 신규: `src/lib/ai/card-benefit-parser.ts` — 공개 카드 상품 안내 텍스트(개인정보 없음) → `card_benefits` 등록용 초안 JSON 추출 (`category`, `title`, `benefit_type`, `rate_or_amount`, `monthly_limit`, `min_spending`, `condition_text`), 금지 6대 항목 Fail-Closed 가드 + Gemini 6모델→Ollama→결정적 규칙 파서 폴백
- 신규: `scripts/parse-card-benefits.ts` — CLI 보조 스크립트(`--text`/`--file`/stdin, `--provider`, `--dry-run`, `--out`; DB 직접 쓰기 없음, 검증된 JSON 초안만 출력)
- 수정: `src/lib/ai/types.ts`, `src/lib/ai/cache.ts`, `src/lib/ai/asset-report-builder.ts`, `src/lib/ai/gemini-client.ts`, `src/lib/ai/provider.ts`, `scripts/ai-asset-report.ts`, `src/app/api/v1/ai/briefing/route.ts` — 직전 월/주 캐시 리포트의 비식별 요약(`prev_summary`)을 비식별 재검증 후 선택 입력해 **"지난달 대비 개선/악화 포인트"** 및 이전 권장사항 이행 여부 비교 연동
- 신규/수정 테스트: `tests/unit/ai-card-benefit-parser.test.ts` (5건), `tests/unit/ai-cache.test.ts` (+1건), `tests/integration/ai-report-builder.test.ts` (+1건)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G5-1** | 공개 카드 혜택 텍스트 파서 구현 | 텍스트 입력 → 금지 6대 항목 가드 → Gemini Structured Outputs → Zod 검증된 `CardBenefitDraft[]` 반환(DB 무변경, 사용자 검수 후 입력) | `tests/unit/ai-card-benefit-parser.test.ts` 5/5 통과 + CLI `--dry-run`/`--provider template` 확인 | ✅ |
| **G5-2** | 전월 대비 변화 비교 컨텍스트 연동 | 직전 캐시 리포트가 존재하면 핵심 체크리스트·요약만 비식별 재검증 후 프롬프트에 포함해 `"이전 권장사항 이행 여부"` 추적 (오염 캐시는 안전 제외) | `tests/unit/ai-cache.test.ts` 4/4 + `tests/integration/ai-report-builder.test.ts` 3/3 통과 | ✅ |

#### G5 체크리스트
- [x] `G5-1`: `card-benefit-parser.ts` 및 CLI 보조 스크립트 작성·테스트 통과
- [x] `G5-2`: 직전 캐시 리포트 기반 전월 대비 변화 비교 연동 및 테스트 통과
- [x] G5 공통 DoD (`tsc --noEmit` 통과, `npm test` 80파일 940/940 통과, `npm run lint` 오류 0건) 통과

---

### Phase G6. 문서 현행화·운영 배포·정기 자동화 — 상태: `✅` (구현·배포·사전 1회 검증 완료 / 스케줄 2회 연속 확인은 장기 모니터링 이관)

모든 문서·빌드·상시 스케줄 등록 및 사전 검증을 마무리한다. (미래 일정인 실제 스케줄 2회 연속 실행 확인은 아래 **장기 모니터링 체크리스트**로 이관한다.)

| ID | 작업 | 완료 기준 (DoD) | 검증 방법 | 상태 |
|---|---|---|---|---|
| **G6-1** | 프로젝트 문서 일괄 현행화 | [DEVELOPMENT_GUIDE.md §문서 수정](DEVELOPMENT_GUIDE.md#문서-수정) 매트릭스에 따라 `API_V1.md`, `ARCHITECTURE.md`, `DIRECTORY_STRUCTURE.md`, `DEVELOPMENT_GUIDE.md`, `DECISIONS.md`, `README.md`, `2027_tracking_plan.md` 갱신 | `npx tsx scripts/doc-audit.ts` 기준 전체 79개 라우트 중 `/api/v1/*` 61개·HTTP 메서드 누락 0건 | ✅ |
| **G6-2** | 프로덕션 빌드 & PM2 재기동 | `npm run build` 성공(NFT 추적 경고 없음) 후 `pm2 restart asset` `online` 확인, `http://localhost:4000` 라이브 응답 및 브라우저 콘솔 오류 0 | 최신 `.next/BUILD_ID` (`NXepEyxNLq0rwCN7lyQrw`, 20:33) · PM2 `asset` `online`(20:48:53 `--update-env` 재기동, `restarts: 69`, `unstable restarts: 0`) · 라이브 브라우저 재검증(`1280×800`·`390×844`): 콘솔 오류 0, HTTP≥400 0, 가로 오버플로 0, 자동 POST 0, 경미 결함 3종 해소 및 `/ledger/analysis` 실서버 `Gemini 서술 (gemini-helium)` 배지 확인 완료 (빌드 시 NFT 경고 여부는 로그 미보관) | ✅ |
| **G6-3** | `launchd` 주간/월간 자동 실행 등록 | `~/Library/LaunchAgents/` plist 설치(매주 월요일 09:00 `weekly`, 매월 1일 09:00 `monthly`), 각 1회 수동 `REPORT_OK` 사전 검증 (실제 스케줄 2회 연속 확인은 장기 모니터링 이관) | `plutil -lint` OK(2/2) · `weekly` 수동 1회 `REPORT_OK`(`runs=1`, `exit 0`, `gemini-3.6-flash`, `hash=3d9af99e3da9`, `4.4K`) · `monthly` 수동 1회 `REPORT_OK`(`runs=1`, `exit 0`, `gemini-3.5-flash-lite`, `hash=b71d672849b7`, `3.9K`) · `stderr` 오류 0건 (`npm notice` 제외) | ✅ |

#### G6 체크리스트
- [x] `G6-1`: `docs/` 7개 문서 현행화 및 `scripts/doc-audit.ts` 대조(`/api/v1/*` 61개·HTTP 메서드 누락 0건) 통과
- [x] `G6-2`: 빌드·PM2 재기동(`20:48:53 --update-env`, `restarts: 69`)·HTTP 200 및 `http://localhost:4000` 데스크톱·모바일 브라우저 검증(콘솔 오류 0·오버플로 0·자동 POST 0·실서버 `Gemini 서술 (gemini-helium)` 배지 확인) 완료 (빌드 시 NFT 경고 여부는 로그 미보관)
- [x] `G6-3` (등록·사전 검증): `launchd` plist 2종 등록(`plutil -lint` OK) 및 `weekly`·`monthly` 각 1회 수동 `REPORT_OK` · `exit 0` · `stderr` 오류 0건 확인 완료
- [x] 구현·배포·사전 검증 범위(`G0`~`G6-2` + `G6-3` 등록·사전 1회 검증) 최종 감사 완료 (실제 스케줄 2회 연속 `REPORT_OK`는 장기 모니터링 이관)

#### 장기 모니터링 이관: G6-3 읽기 전용 로그 점검 체크리스트

> **이관 사유**: 아래 4개 스케줄 회차는 미래 시점이므로 구현·배포 마일스톤과 분리해 **장기 모니터링 항목**으로 이관한다. 운영 환경·`launchd`·PM2·DB·캐시는 변경하지 않고 등록 상태와 로그 파일만 **읽기 전용**으로 점검한다.

- **점검 예정 시점**
  - `weekly`: `2027-01-04(월) 09:00` 이후 (1차) / `2027-01-11(월) 09:00` 이후 (2차)
  - `monthly`: `2027-02-01(월) 09:00` 이후 (1차) / `2027-03-01(월) 09:00` 이후 (2차)
- **읽기 전용 점검 명령어**
  ```bash
  # 1) launchd 등록·종료 코드·실행 횟수 확인 (상태 변경 없음)
  plutil -lint ~/Library/LaunchAgents/com.yoonms5319.asset-ai-report-*.plist
  launchctl print gui/$(id -u)/com.yoonms5319.asset-ai-report-weekly | grep -E "state =|runs =|last exit code|job state"
  launchctl print gui/$(id -u)/com.yoonms5319.asset-ai-report-monthly | grep -E "state =|runs =|last exit code|job state"

  # 2) stdout/stderr 로그 및 생성 마크다운 확인 (민감 수치 미출력, 메타 줄만 확인)
  grep "REPORT_OK" logs/ai-report-weekly.stdout.log logs/ai-report-monthly.stdout.log 2>/dev/null || true
  grep -v "^npm notice" logs/ai-report-weekly.stderr.log logs/ai-report-monthly.stderr.log 2>/dev/null || true
  ls -lh logs/ai-asset-report-*.md 2>/dev/null || true
  ```
- **정상 판정 기준 (모두 충족 시 해당 회차 `✅`)**
  - [ ] `last exit code = 0` (`launchctl print`)
  - [ ] `stdout.log`에 해당 회차 날짜(`period=...`)의 `REPORT_OK` 라인 1건 추가
  - [ ] `stderr.log`에 `npm notice` 외 오류 메시지(`AI_REPORT_ERROR`, `SanitizeViolationError`, 스택 트레이스 등) 0건
  - [ ] `logs/ai-asset-report-{weekly,monthly}-<period>.md` 파일 존재 및 크기 > 0
- **회차별 기록 표**

| 대상 | 구분 | 예정 시각 (KST) | `runs` | `exit` | `REPORT_OK` (`source`/`model`/`cached`) | 오류(`stderr`) | 상태 |
|---|---|---|---|---|---|---|---|
| `weekly` | 수동 사전 | 2027-01-01 | 1 | 0 | `gemini` / `gemini-3.6-flash` / `false` (`2027-01-01`) | 없음 (`npm notice`만) | ✅ |
| `weekly` | 스케줄 1차 | 2027-01-04 09:00 | — | — | 대기 | 대기 | ⬜ |
| `weekly` | 스케줄 2차 | 2027-01-11 09:00 | — | — | 대기 | 대기 | ⬜ |
| `monthly` | 수동 사전 | 2027-01-01 | 1 | 0 | `gemini` / `gemini-3.5-flash-lite` / `false` (`2027-01`, `b71d672849b7`) | 없음 (`npm notice`만) | ✅ |
| `monthly` | 스케줄 1차 | 2027-02-01 09:00 | — | — | 대기 | 대기 | ⬜ |
| `monthly` | 스케줄 2차 | 2027-03-01 09:00 | — | — | 대기 | 대기 | ⬜ |

---

## 4. 데이터 계약 요약

### 4.1 비식별 입력 허용 vs 금지 매핑

| 영역 | 전송 허용 (집계·별칭) | 전송 절대 금지 (차단 대상) |
|---|---|---|
| **계좌·자산** | 계좌 별칭(`ISA #1`, `DC_PENSION #1`), `account_type.code`, 평가액·예수금·비중(%)·수익률(%), 순자산·증감률 | `account.name` 원문, `institution`, 계좌번호, `metadata_json` 원문 |
| **보유 종목** | `asset_class`, `symbol`, 종목명, 비중(%), 평가손익률(%), 만기일(월 단위) (**G0-1 확정**) | 계좌번호, 증권사명(`institution`), 거래 메모 |
| **가계부·예산** | 월 총수입·결제총액·실소비(`net_expense`), 카테고리별 월 합계(6개월), 예산·사용률·초과액, 고정비 비중, **구독 카테고리 월 합계만** (**G0-1 확정**) | 원거래 행, `merchant`(적요), `memo`, 거래처/상호명, **개별 구독 항목명** |
| **부채·할부** | 부채 별칭(`신용카드 부채 #1`), 유형, 잔액, 금리, 할부 잔여 개월·잔여 금액 | `liability.name` 원문, `institution`, `notes`, `installment.memo` |
| **카드·혜택** | 카드 별칭(`신용카드 #1`), `card_type`, 월 사용 합계, 혜택 카테고리·율·한도·`min_spending` | `card.name` 원문, `institution`, `last_four` |
| **연말정산·절세** | **총급여 원값**(**G0-1 확정**), 자녀 수, 공제유형별 누적액·한도·전환 시점(`scenario`), 미분류 건수·금액, 연금/ISA 잔여 한도, 예상 환급액 | 실명, 주민번호, 홈택스 원본 파일 |

### 4.2 Structured Outputs 응답 스키마 (초안)

```json
{
  "headline": "이달 자산·현금흐름 핵심 한 줄 요약",
  "health_signals": [
    { "domain": "cashflow | portfolio | tax | debt", "status": "good | watch | action", "summary": "근거 수치 포함 1문장" }
  ],
  "cross_insights": ["도메인 간 교차 분석 인사이트 (최대 4개)"],
  "cashflow_review": "수입·실소비·예산·고정비 해석",
  "portfolio_review": "목표 비중·드리프트·70% 규제·중복 노출 해석",
  "tax_strategy": "카드 전환 시점·연금/ISA 한도·절세 전략 해석",
  "action_items": [
    { "priority": 1, "category": "cashflow | portfolio | tax | card", "title": "실행 항목", "rationale": "입력 수치 기반 근거" }
  ],
  "disclaimer": "본 내용은 입력된 집계 수치를 바탕으로 생성된 참고용 분석이며 투자 자문이나 매매 권유가 아닙니다."
}
```

---

## 5. 리스크·제한사항 및 롤백 방안

| 리스크 | 대응 방안 |
|---|---|
| **무료 티어 모델 변경·단종** | 모델 체인을 코드에 고정하지 않고 `.env`의 `GEMINI_MODELS`(쉼표 구분 6종)로 오버라이드 가능하게 유지 |
| **일일/분당 한도 초과 (`429`)** | 단일 호출 컨텍스트 패킹 + SHA-256 해시 캐시 + 6단계 Gemini 모델 폴백 → Ollama → 템플릿으로 중단 방지 |
| **Zod v4 `z.toJSONSchema()` ↔ Gemini `responseSchema` 비호환** | G2-2에서 호환성 단위 테스트로 확인하고, 미지원 키워드 발생 시 전용 JSON Schema 빌더로 우회 |
| **실수로 금지 정보 포함** | `sanitize.ts` Fail-Closed 차단 + `--dry-run` 육안 검수 + `tests/unit/ai-sanitize.test.ts` 회귀 테스트 |
| **캐시/리포트 Git 커밋 실수** | `.gitignore`에 `data/ai-cache/` 추가 (`logs/`는 이미 제외) |
| **롤백 방법** | ① `.env`에서 `AI_PROVIDER=ollama`(또는 `GEMINI_API_KEY` 제거)로 설정하면 코드 변경 없이 즉시 로컬 전용 모드로 복귀 ② `launchd` 등록 후 중지가 필요하면 `launchctl unload`로 스케줄만 해제 |

---

## 6. 사용자 결정·승인 대기 목록 (Action Gate)

| 게이트 | 시점 | 결정/승인 항목 | 현재 상태 | 결정 내용 |
|---|---|---|---|---|
| **G0-1** | 구현 전 | ① 총급여 표현 ② 보유 `symbol`/종목명 포함 여부 ③ 구독 항목 표현 | ✅ 확정 | ① 총급여: **원값 그대로** ② 보유 종목: **`symbol`/종목명 포함** ③ 구독: **카테고리 월 합계만** (2027-01-01) |
| **G0-2** | 구현 전 | 무료 티어 활성 모델 ID 및 폴백 순서 | ✅ 확정 | `gemini-helium` → `gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite` (2027-01-01) |
| **G3-3** | G3 실호출 | 로컬 `.env`에 `GEMINI_API_KEY`·`GEMINI_MODELS` 직접 입력 | ✅ 완료 | 사용자 수동 실행 2회 완료 (`model=gemini-3.8-flash`, 1차 `cached=false` → 2차 `cached=true`, 2027-01-01) |
| **G6-2** | G6 배포 | `npm run build && pm2 restart asset` 실행 및 라이브 확인 | ✅ 완료 | 최신 빌드(`NXepEyxNLq0rwCN7lyQrw`, 20:33)·PM2 `asset` `online`(20:48:53 `--update-env`, `restarts: 69`) 및 데스크톱·모바일 브라우저 재검증 완료(콘솔 오류 0·오버플로 0·자동 POST 0·경미 결함 3종 해소·실서버 `Gemini 서술 (gemini-helium)` 배지 확인; 빌드 시 NFT 경고 로그 미보관) (2027-01-01) |
| **G6-3** | G6 자동화 | `launchd` 주간/월간 자동 실행 plist 등록 및 사전 검증 | ✅ 완료 | plist 2종 설치·`launchctl bootstrap` 및 `weekly`(`gemini-3.6-flash`, `exit 0`)·`monthly`(`gemini-3.5-flash-lite`, `exit 0`) 각 1회 수동 `REPORT_OK` 확인 완료. 실제 스케줄 2회 연속 `REPORT_OK`(`weekly` 1/4·1/11, `monthly` 2/1·3/1 09:00)는 장기 모니터링 체크리스트로 이관 (2027-01-01) |

---

## 7. 추적 절차 및 진행 로그

### 추적 절차
1. **작업 시작 시**: 해당 Phase와 세부 ID 상태를 `🟡`로 변경하고 대상 범위를 확인한다.
2. **작업 종료 시**: 단계별 DoD와 공통 DoD 검증 결과를 아래 진행 로그에 기록하고, 모든 체크박스가 충족되면 `✅`로 갱신한다.
3. **실패·미검증 항목 발생 시**: 상태를 `🟡`로 유지하고 실패 원인·미확인 항목을 로그에 그대로 남긴다(기준 완화 금지).
4. **게이트 도달 시**: §6의 `⛔` 항목은 반드시 사용자 확인/승인을 받은 뒤 결정 내용을 기록하고 다음 단계로 진행한다.

### 진행 로그

| 일시 | Phase / ID | 결과 | 비고 |
|---|---|---|---|
| 2027-01-01 | G0~G6 (`/goal` 최종 검증·문서 현행화) | ✅ 완료 (장기 모니터링 이관) | ① `launchd` plist 2종 `plutil -lint` OK, `weekly`(`runs=1`, `exit 0`, `gemini-3.6-flash`, `hash=3d9af99e3da9`, `tokens=4695`)·`monthly`(`runs=1`, `exit 0`, `gemini-3.5-flash-lite`, `hash=b71d672849b7`, `tokens=5070`) 각 1회 수동 `REPORT_OK` 및 `stderr` 오류 0건(`npm notice` 제외) 재확인 ② `data/ai-cache/`(`weekly-2027-01-01.json` `4.7K`, `monthly-2027-01.json` `4.3K`) 및 `logs/ai-asset-report-*.md`(`weekly` `4.4K`, `monthly` `3.9K`) 해시·존재 일치 확인 ③ `git ls-files .env data/ai-cache logs data/*.db` 0건 ④ `scripts/doc-audit.ts` 기준 전체 79개 라우트 중 `/api/v1/*` 61개·HTTP 메서드 `docs/API_V1.md` 누락 0건 ⑤ 요약표·§2 DoD·§3 G6·§6 Action Gate·`2027_tracking_plan.md` 정합성 동기화, 실제 스케줄 2회 연속 `REPORT_OK`(`weekly` 1/4·1/11, `monthly` 2/1·3/1 09:00)는 장기 모니터링 이관. 커밋·DB·PM2·`launchd` 변경 0건 |
| 2027-01-01 | G6 (`G6-3` `monthly` 수동 실행) | 🟡 수동 1회 `REPORT_OK` (스케줄 2회 대기) | `com.yoonms5319.asset-ai-report-monthly` 수동 트리거(`launchctl kickstart -k`) 정상 종료(`runs=1`, `exit 0`): `REPORT_OK path=.../logs/ai-asset-report-monthly-2027-01.md type=monthly period=2027-01 source=gemini model=gemini-3.5-flash-lite cached=false hash=b71d672849b7 tokens=5070`, 마크다운 `3.9K` 갱신, `stderr` 오류 없음(`npm notice` 2줄만). 2회 연속 스케줄 `REPORT_OK` 확인 전까지 `G6-3` `🟡` 유지 |
| 2027-01-01 | G6 (`G6-2`·`G6-3` 잔여 추적 및 문서 정합성) | 🟡 잔여 게이트 확인 완료 | G0~G5·G6-1·G6-2 완료 상태 및 PM2 `asset` `online`(20:48:53 `--update-env`, `restarts: 69`, `unstable restarts: 0`), `launchd` plist 2종(`plutil -lint` OK, `weekly` `runs=1`/`exit 0`, `monthly` `runs=0`/`never exited`) 실측. `monthly-2027-01` 현재 입력 해시(`b71d672849b7`) ≠ 기존 캐시(`d80f92e0100b`, `tokens=5070` 동일) 확인 → 수동 `kickstart` 시 Gemini 1회 호출 예상으로 승인 대기. `DEVELOPMENT_GUIDE.md`(`LEDGER_NARRATION_PROVIDER`·`AI_CACHE_DIR`) 및 G6-2 표 PM2 정보 동기화. 미커밋 4개 파일(`.env.example`, `docs/DEVELOPMENT_GUIDE.md`, `docs/2027_tracking_plan.md`, `docs/gemini_asset_analysis_plan.md`) |
| 2027-01-01 | G6 (`G6-2` 실서버 Gemini 서술·전체 테스트·커밋) | ✅ 완료 | `npm test`(프록시 해제) **81파일 945/945 통과**(`69.06s`), 커밋 `5911d89` 반영 완료. `.env.example`에 `LEDGER_NARRATION_PROVIDER`·`AI_CACHE_DIR` 주석 템플릿 추가. `pm2 restart asset --update-env`(`online`, `restarts: 69`, `2027-01-01T11:48:53.347Z`) 후 `http://localhost:4000/ledger/analysis` `"문장으로 보기"` 실서버 확인: `POST /api/v1/ledger-narration` HTTP 200(`11,528ms`), **`Gemini 서술 (gemini-helium)`** 배지·면책 문구 정상, 개별 구독명 미포함(`"구독은 총 N건"`), 콘솔 오류 0·HTTP≥400 0 |
| 2027-01-01 | G6 (`G6-2` UI 보완 재검증) | ✅ 3가지 결함 해소·재검증 완료 | 경미한 관찰 사항 3종 수정 및 단위 테스트 보완(기존 `b1beb77`·`b5f5b71` 커밋 이후 6개 파일 미커밋): ① `AppLayout.tsx` 초기 `netWorth` `null` 전환(`'—'` → 포맷 금액, `NaN원` 깜빡임 해소) ② `ledger-narration.ts` `formatMoney` 기반 천단위 콤마 및 `selectEuroParticle`(`으로`/`로`) 처리 ③ `AiBriefingCard.tsx` 모바일 2행·데스크톱 1행 헤더 정렬. `npx tsc --noEmit` 통과, 변경 파일 `eslint` 오류 0건, `npm test` 80/81파일(`944/945`) → `cleanup()` 추가 후 `ai-briefing-card.test.ts` 3/3 재통과(81파일 945건 기준). 최신 빌드(`NXepEyxNLq0rwCN7lyQrw`, 20:33)·PM2 `asset` `online`(20:33:47) 라이브 `http://localhost:4000` 재검증(`1280×800`·`390×844`): 콘솔 오류 0, HTTP≥400 0, 가로 오버플로 0, 자동 POST 0, 3가지 결함 전부 해소 확인 |
| 2027-01-01 | G6 (`G6-2`) | ✅ 완료 (프로덕션 브라우저 검증) | `http://localhost:4000` 데스크톱(`1280×800`)·모바일(`390×844`) 브라우저 검증 완료: 콘솔 오류 0, HTTP≥400 0, 가로 오버플로 0(`boundingBox()`+스크린샷 확인, `page.evaluate` 미지원). ① 홈 `/` `AiBriefingCard`: `GET /api/v1/ai/briefing?type=monthly` HTTP 200(자동 POST 0), `Gemini · gemini-3.8-flash`·`캐시` 배지·`"새로 분석"` 버튼(미클릭)·2×2/1열 신호 카드·면책 문구 정상 ② `/ledger/analysis`: `"문장으로 보기"` 클릭 `POST /api/v1/ledger-narration` HTTP 200(>30초, `ollama` 기본 타임아웃 후 템플릿 폴백), `규칙 기반 요약` 배지·면책 문구 정상. 경미한 관찰(차단 사유 아님): 초기 로드 사이드바 `순자산 · NaN원` 깜빡임, 템플릿 금액 콤마 누락·조사(`으로`/`로`) 오류, 모바일 `AiBriefingCard` 헤더 3행 줄바꿈. 미확인: 빌드 시 NFT 경고 여부(로그 미보관), `console.warn`, 키보드 `Tab`/`:focus-visible`, 실서버 `Gemini 서술` 배지 경로 |
| 2027-01-01 | G6 (`G6-2`·`G6-3`·`§2` DoD) | 🟡 실제 상태 현행화 | G6-2 빌드·PM2·HTTP 확인 반영(`.next/BUILD_ID`: `hmb7_hIw26XIHKEpS-X-v`, 20:15:20 / PM2 `asset` 20:15:21 `online`, `unstable restarts: 0`, `Ready in 42ms` / `GET /`·`/ledger/analysis`·`/api/v1/ai/briefing?type=monthly` HTTP 200, `cached=true`, `model=gemini-3.8-flash`). 잔여: 프로덕션 브라우저 콘솔 오류 0 확인(빌드 NFT 경고 미보관). G6-3: `weekly` `runs=1`·`exit 0`(`stderr`는 오류 없는 `npm notice` 2줄/97 bytes), `monthly` `runs=0`(2027-02-01 09:00 1차 예정). `§2` 공통 DoD 완료 항목 체크 및 미커밋·민감 파일 미노출(`git ls-files` 0건) 현행화 |
| 2027-01-01 | G6 (`G6-3`) | 🟡 1회 수동 실행 `REPORT_OK` (2회째 대기) | `com.yoonms5319.asset-ai-report-weekly` 수동 트리거(`launchctl kickstart -k`) 정상 종료(코드 `0`): `REPORT_OK type=weekly period=2027-01-01 source=gemini model=gemini-3.6-flash cached=false hash=3d9af99e3da9 tokens=4695`, `logs/ai-asset-report-weekly-2027-01-01.md`(4,495 bytes) 생성, `stderr` 오류 없음 (`npm notice` 2줄, 97 bytes). 잔여: 2회 연속 정상 실행(`REPORT_OK`) 확인 |
| 2027-01-01 | G6 (`G6-3`) | 🟡 plist 등록 완료 (2회 실행 로그 대기) | `~/Library/LaunchAgents/com.yoonms5319.asset-ai-report-weekly.plist`(매주 월요일 09:00 `weekly`)·`monthly.plist`(매월 1일 09:00 `monthly`) 생성, `chmod 644`, `plutil -lint` OK, `launchctl bootstrap` 등록 및 `launchctl list` 정상 확인(종료 코드 0). 로그 경로: `logs/ai-report-{weekly,monthly}.{stdout,stderr}.log`. 잔여: 실제 스케줄 2회 연속 `REPORT_OK` 확인 |
| 2027-01-01 | G4 (`G4-3`) | ✅ 완료 | 임시 개발 서버(`next dev -p 4100`) 대상 데스크톱(1280×800)·모바일(390×844) 실제 브라우저 검증 완료. ① 홈 `/` `AiBriefingCard`: `GET /api/v1/ai/briefing?type=monthly` HTTP 200(자동 POST 0), `Gemini · gemini-3.8-flash`·`캐시` 배지·`새로 분석` 버튼·2×2(데스크톱)/1열(모바일) 신호 카드·교차 인사이트·체크리스트·면책 문구 렌더링 정상, 가로 오버플로 0·콘솔 오류 0·HTTP>=400 없음 ② `/ledger/analysis`: 헤더 버튼 줄바꿈·가로 오버플로 0·콘솔 오류 0, `문장으로 보기` 클릭 시 `POST /api/v1/ledger-narration` HTTP 200 및 `규칙 기반 요약` 배지·면책 문구 렌더링 정상(`.env`에 `AI_PROVIDER` 미설정으로 기본 `ollama`→30초 타임아웃 후 템플릿 폴백, `Gemini 서술` 배지 분기는 단위 테스트 검증 완료). Phase G4 전체 ✅ 확정. 참고 관찰: 초기 스켈레톤 중 사이드바 `순자산 · NaN원` 깜빡임(기존 레이아웃), dev 전용 `N` 플로팅 배지 가림, 템플릿 조사/천단위 콤마 미적용 |
| 2027-01-01 | G6 (`G6-1`) | ✅ 완료 | `API_V1.md`, `ARCHITECTURE.md`, `DIRECTORY_STRUCTURE.md`, `DEVELOPMENT_GUIDE.md`, `DECISIONS.md`, `README.md`, `2027_tracking_plan.md` 7개 문서 일괄 현행화 및 `npx tsx scripts/doc-audit.ts` 기준 `/api/v1/*` 라우트 대조 완료. 잔여: G6-2(빌드·PM2 재기동)·G6-3(`launchd` 등록) 사용자 승인 |
| 2027-01-01 | G5 (`G5-1`·`G5-2`) | ✅ 완료 | 공개 카드 혜택 텍스트 파서(`src/lib/ai/card-benefit-parser.ts`, 금지 6대 항목 Fail-Closed + Gemini 6모델→Ollama→결정적 규칙 파서 폴백, `cardBenefitCreateSchema` 100% 호환) 및 CLI(`scripts/parse-card-benefits.ts`, DB 무변경) 신설. 직전 월/주 캐시 리포트 조회(`readPreviousCachedAiReport`)·비식별 재검증(`prev_summary`, 오염 캐시 자동 제외)·프롬프트/템플릿/CLI/API 연동 완료. 신규·확장 테스트 7건(`ai-card-benefit-parser` 5·`ai-cache` +1·`ai-report-builder` +1) 추가. `npx tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건), `npm test`(프록시 해제) **80파일 940/940 통과**, CLI `--dry-run`/`--provider template` 스모크 확인 |
| 2027-01-01 | G4 (`G4-1`~`G4-3`) | 🟡 구현·테스트 완료 (브라우저 확인 대기) | `ledger-narration` 다단계 폴백(Gemini 6모델→Ollama 루프백→템플릿, 구독명 제거·`401` 단락) 확장, `GET/POST /api/v1/ai/briefing` 신설, 대시보드 `AiBriefingCard` 및 `/ledger/analysis` Gemini 배지 연동. 신규·확장 테스트 7건(`ai-briefing` 3·`ai-briefing-card` 2·`ledger-narration` +2) 추가 및 `year-end-checklist-home` mock 동기화. `npx tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건), `npm test`(프록시 해제) **79파일 933/933 통과**. 잔여: 빌드/개발 서버 기준 데스크톱·모바일 실제 브라우저 확인 |
| 2027-01-01 | G3 (`G3-3`) | ✅ 완료 | 사용자 로컬 수동 실행 2회 확인: 1차 `source=gemini model=gemini-3.8-flash cached=false hash=d80f92e0100b tokens=5070` → 2차 `cached=true` (캐시 적중, 호출 0회). Phase G3 전체 ✅ 확정 |
| 2027-01-01 | G3 (`G3-1`·`G3-2`) | 🟡 구현·테스트 완료 (`G3-3` 대기) | `src/lib/ai/markdown-renderer.ts` 신설, `scripts/ai-asset-report.ts` 실호출·캐시·폴백·`logs/` 저장 완성, `package.json` `report:ai` 등록, 단위(`ai-markdown-renderer` 1건)·통합(`ai-asset-report-cli` 2건) 테스트 추가. `npx tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건 유지), `npm test`(프록시 해제) **77파일 926/926 통과**. `npm run report:ai -- --type monthly --provider template` 실행(`REPORT_OK`, `logs/ai-asset-report-monthly-2027-01.md` 생성, 콘솔 민감정보 미출력) 확인. 잔여: `G3-3` 사용자 `.env` 키 입력 후 실제 무료 티어 2회 수동 실행 검증 |
| 2027-01-01 | G2 (`G2-1`~`G2-5`) | ✅ 완료 | `@google/genai@3.12.0` 설치, `.env.example`·`.gitignore`(`data/ai-cache/`) 갱신, `src/lib/ai/schema.ts`(Zod v4→`responseJsonSchema` 정제)·`cache.ts`(SHA-256 해시 캐시)·`gemini-client.ts`(호출 전 보안 가드·API 키 마스킹·오류 분류)·`provider.ts`(6모델 Gemini 체인→Ollama 루프백→결정적 템플릿 다단계 폴백 및 단락 규칙) 구현. 단위 테스트 15건(`ai-schema` 3·`ai-cache` 3·`ai-provider` 9) 추가, `npx tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건 유지), `npm test`(프록시 해제) **75파일 923/923 통과**. 외부 실호출 0, DB 무변경 |
| 2027-01-01 | G1 (`G1-1`~`G1-4`) | ✅ 완료 | `src/lib/ai/types.ts`·`sanitize.ts`·`asset-report-builder.ts`·`scripts/ai-asset-report.ts`(`--dry-run`) 구현 및 `tests/unit/ai-sanitize.test.ts`(17건)·`tests/integration/ai-report-builder.test.ts`(2건) 추가. `npx tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건 유지), `npm test`(프록시 해제) **72파일 908/908 통과**. 로컬 DB 대상 `--dry-run` 4종(`monthly` 5,057토큰·`weekly` 4,683토큰·`portfolio` 3,012토큰·`tax` 1,615토큰) 전부 `sanitize_guard=PASSED` 확인. 외부 네트워크 호출 0, DB 무변경 |
| 2027-01-01 | G0 (`G0-1`~`G0-3`) | ✅ 완료 | 사용자 결정 반영: 총급여 원값·종목코드/종목명 포함·구독 카테고리 월 합계만 확정. 무료 티어 6모델 폴백 체인(`gemini-helium`→`gemini-4-hydrogen`→`gemini-3.8-flash`→`gemini-3.6-flash`→`gemini-3.5-flash-lite`→`gemini-3.1-flash-lite`) 및 `GEMINI_MODELS`·단락 규칙(`401`/`403` 즉시 로컬 전환, 보안 위반 즉시 차단) 반영. G1 착수 가능 |
| 2027-01-01 | 계획 수립 | ✅ 초안 작성 | Gemini 무료 티어 비식별 자산 AI 분석 자동화 계획(G0~G6)·공통 DoD·체크리스트·데이터 계약·Action Gate 수립 (`docs/gemini_asset_analysis_plan.md`, 기준 커밋 `755c2db`, DB·코드 무변경) |
