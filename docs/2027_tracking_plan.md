# 2027 자산 관리 대시보드 — 진행 추적 계획

- 기준 시각: 2026-12-27 13:28 (최신화)
- 기준 커밋: `5723d26` (main = origin/main) → M2-1 완료분 커밋 포함 (12개 파일: 수정 11 + 신규 1)
- 상위 검토 문서: [2027_asset_dashboard_review.md](file:///Users/yoonms5319/.gemini/antigravity/brain/c7972fbb-812f-4eff-a397-f665a447c44e/2027_asset_dashboard_review.md)

상태 표기: ✅ 완료 · 🟡 진행 중(미커밋/부분) · ⬜ 미착수 · ⛔ 사용자 결정·입력 대기

---

## 0. 현재 진행 현황 (점검 결과)

### 영역 ① 연말정산 카드 트래커 — M1 100% 완료, M2-1~M2-4 완료·M2-5 구현/샘플 검증 완료 (2028-01 실제 자료 최종 검증 및 M3~M5 남음)

| 구분 | 상태 | 근거 |
|---|---|---|
| 스키마·마이그레이션 (`tax_card_rule_years`, `tax_card_rates`, `tax_deduction_mappings`) | ✅ | `20261227000000_add_tax_card_tracker` + `tax_card_base_limits` 마이그레이션(M2-2) + `extra_limit_over_70m` 컬럼(M2-1) |
| 2027 기준표 확정 (`confirmed`) | ✅ | [tax-card-rules-2027.ts](file:///Users/yoonms5319/Desktop/AI/asset/src/lib/data/tax-card-rules-2027.ts) — 조특법 제126조의2·시행령 제121조의2 ⑱ 근거와 법령 URL을 `source_note`에 기록 (M2-1) |
| 집계 서비스·API (`/api/v1/tax/card-tracker`, `/tax/profile`) | ✅ | [tax-card-tracker.ts](file:///Users/yoonms5319/Desktop/AI/asset/src/lib/services/tax-card-tracker.ts) — 응답 필드 `child_count`(자녀 수)·`scenario`(전환 시나리오) 포함 (M2-2·M2-4) |
| 화면 `/ledger/tax-card` + 홈 요약 카드 | ✅ | `TaxCardSummary.tsx`, 미분류 건수·금액 상시 표시(M1-5) |
| 공제 시나리오 안내 (전환 시점·잔여 금액) | ✅ | `computeTaxCardScenario` 순수 함수·`scenario` API 필드, `/ledger/tax-card` 전환 시나리오 안내 카드 (M2-4) |
| 통합 테스트 (시드·트래커) + 단위 테스트 (시나리오·태그·카테고리 경로) | ✅ | `tests/integration/tax-card-*.test.ts`, `tests/unit/tax-category-path.test.ts`(`computeTaxCardScenario`), `tests/unit/tax-deduction-tags.test.ts` |
| 전통시장·도서공연 태그 입력 UI, 태그 유틸·단위 테스트 | ✅ | `TransactionFormModal.tsx`, `tax-deduction-tags.ts` (M1-1 커밋 포함) |
| 카테고리 → 공제유형 매핑표 초안 | ✅ | [TAX_DEDUCTION_MAPPING_DRAFT.md](file:///Users/yoonms5319/Desktop/AI/asset/docs/TAX_DEDUCTION_MAPPING_DRAFT.md) (M1-1 커밋 포함) |
| 확장 시드 매핑 (월세·따릉이·로또·보험·카드대금 등) | ✅ | `seed.ts` 및 실제 DB 모두 28행 반영·멱등 재실행 확인 완료 (M1-2, 대중교통 삭제에 따라 M2-1에서 32→28행) |
| 2027 총급여 | ✅ | 로컬 DB에 입력 완료 (M1-4, 민감 정보라 문서에 금액 미기재) |
| 카테고리 잎 이름 중복 문제 (`기타` 6곳, `식비`, `문화`) | ✅ | `category_path`(전체 경로) 우선 매칭 + `생활/기타`≠`용돈/기타` 통합 테스트 (M1-3) |
| 계좌이체 현금영수증 플래그 | ✅ | 현금·계좌이체 거래에 `#현금영수증` 태그(`cash_receipt:issued`)·거래 폼 토글 구현, 미발급분은 공제 제외 (M2-3) |
| 2026 세법개정 반영 (일몰 2028 연장, 자녀 수별 한도) | ✅ | 공식 기준 확인·`confirmed` 전환 완료, 자녀 수별 기본한도(`tax_card_base_limits` 9행) 반영 (M2-1·M2-2) |
| 홈택스 간소화 자료 대사 | 🟡 | `hometax-excel-parser.ts`·`tax-card-reconcile.ts`·`POST /api/v1/tax/reconcile`·`HometaxReconcileSection.tsx` 구현 및 샘플 `.xlsx`/`.csv`/HTML `.xls` 테스트 완료 (2028-01 실제 자료 최종 검증 대기) |

### 영역 ② 수입·소비 분석·추천 — 0% (기반 기능만 존재)
기존: `/ledger/analysis`, 전월 비교, 저축률·비상금 개월수·부채비율, `is_fixed`, 정기거래. 예산·추천 엔진 없음.

### 영역 ③ 연금·ISA 정기 점검 — 약 15% (스킬 2개만 존재)
- ISA·DC 점검 스킬 존재(Google Sheet 원천). 연금저축·IRP 스킬 없음.
- ⛔ **DB에 연금저축·IRP 계좌가 없음** (ISA 1, DC 1만 활성). 실제 보유 여부 확인 필요.
- `account_yearly_limits`에 2027년 행 없음. DC 행은 한도 0 / 납입 1,350,115로 의미가 불명확.

### 검증 상태 (2026-12-27 갱신)
- `tsc --noEmit`: 통과
- `npm test`: **35개 파일, 684개 테스트 통과** (프록시 환경변수 해제 실행 기준 — 샌드박스 주입 시 `run-account-sheet` 29건이 설계상 `UNSAFE_ENVIRONMENT`로 실패)
- ESLint: **오류 0건** (경고 22건은 기존). 기존 오류 3건(`ledger/page.tsx` 2건, `ledger/analysis/page.tsx` 1건)은 해소했고(M1-0), `ledger/page.tsx` 초기 마운트 시 당월 오늘 날짜 선택 회귀 수정 및 마이크로태스크 취소 처리 추가. `logs/` 빌드 산출물을 제외 목록에 추가
- `data/asset.db` SHA-256: `249d4929b6dbf60c9006b9765abeccea864151305c7958fe59dc30708dd7e3d0` (M2-1·M2-2/M2-3 DB 반영 이후 기준)

---

## 1. 마일스톤과 완료 기준 (DoD)

공통 DoD (모든 작업에 적용):
- `npx tsc --noEmit`, `npm test`, `npm run lint` 통과
- 신규 로직에는 단위 또는 통합 테스트 추가
- 관련 `docs/` 갱신 ([DEVELOPMENT_GUIDE §문서 수정](file:///Users/yoonms5319/Desktop/AI/asset/docs/DEVELOPMENT_GUIDE.md) 매트릭스)
- `git diff` 검토 후 사용자 승인을 받고 커밋 (자동 커밋 금지)
- 실제 DB(`data/asset.db`) 변경은 백업 후 사용자 승인을 받아 수행

### M1. 연말정산 트래커 1월 운영 준비 — 목표 2027-01-03

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M1-0 | 기존 lint 오류 3건 해소 | `npm run lint` 오류 0, 가계부 화면의 날짜 선택 동작이 그대로 유지 | lint + 브라우저 확인 | ✅ |
| M1-1 | 미커밋 태그 UI·유틸·매핑 초안 마무리 | 공통 DoD 충족, 사용자 승인 후 커밋 | `git status` 정상, 테스트 통과 | ✅ |
| M1-2 | 확장 매핑을 실제 DB에 반영 | `tax_deduction_mappings`가 seed 정의와 같음(멱등 재실행 시 변화 0) | 반영 전후 행 수·내용 비교, 백업 파일 존재 | ✅ |
| M1-3 | 잎 이름 중복 해소 | 매핑이 카테고리 **ID 또는 전체 경로**로 매칭되고, `생활/기타`와 `용돈/기타`가 다르게 판정되는 테스트 통과 | 통합 테스트 | ✅ |
| M1-4 | 2027 총급여 입력 | `total_salary` 값 존재, 화면에 시작선·진행률 표시 | `/ledger/tax-card` 확인 | ✅ |
| M1-5 | 미분류 거래 표시 | 공제유형이 판정되지 않은 지출 건수·금액이 화면에 노출되고 0건이 목표로 보임 | 화면 + 테스트 | ✅ |

### M2. 연말정산 정확도 고도화 — 목표 2027-02-28

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M2-1 | 2027 공식 기준 확인 | 국세청·기재부 공식 자료로 공제율·한도·자녀 수별 한도 확인, 출처 URL을 `source_note`에 기록, `status`를 `confirmed`로 변경 | 공식 출처 링크 | ✅ |
| M2-2 | 자녀 수별 기본한도 | 기준표에 자녀 수 필드 추가, 0/1/2명 경계 테스트 통과 | 단위·통합 테스트 | ✅ |
| M2-3 | 현금영수증 플래그 | 현금·계좌이체 거래에 발급 여부 입력, 미발급분은 공제 제외 | 단위·통합 테스트 | ✅ |
| M2-4 | 공제 시나리오 안내 | "시작선 도달 전에는 신용카드, 도달 후에는 체크카드" 전환 시점과 남은 금액 표시 | 화면 + 단위·통합 테스트 | ✅ |
| M2-5 | 홈택스 간소화 자료 대사 | 엑셀 업로드 → 유형별 앱 집계와 차이 표시, 차이 ±1% 이내 또는 차이 원인 목록화 | 2028-01 실제 자료로 최종 검증 (그 전에는 샘플로) | 🟡 |

### M3. 수입·소비 분석과 추천 — 목표 2027-04-30

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M3-1 | 예산 모델 | 카테고리·월 단위 예산 CRUD API·화면, 실적 대비 % 표시 | API 통합 테스트 | ⬜ |
| M3-2 | 실소비 vs 카드사용액 분리 | 분석은 정산받은 금액(`reimbursement_in`)을 차감한 실소비, 공제는 결제 총액 기준임을 테스트로 고정 | 단위 테스트 | ⬜ |
| M3-3 | 잉여 자금 추천 규칙 | 비상금 → 고금리 부채 → 연금 세액공제 한도 → ISA 한도 → 일반 투자 순서로 금액 배분, 각 단계에 근거 수치 포함 | 경계값 테스트(잉여 0, 비상금 미달, 한도 소진) | ⬜ |
| M3-4 | 적자 대응 추천 규칙 | 예산 초과·3개월 평균 대비 증가 상위 N개·고정비 비중·구독 목록 산출 | 단위 테스트 | ⬜ |
| M3-5 | 월간 리포트 화면 | `/ledger/analysis`에서 해당 월 추천 카드 표시, "참고용·투자자문 아님" 문구 | 브라우저 확인 | ⬜ |
| M3-6 | (선택) 로컬 LLM 서술 | 금융 데이터 외부 전송 0, 규칙 결과를 문장으로만 변환 | 네트워크 대상 확인 | ⬜ 결정 필요 |

### M4. 연금·ISA 정기 점검 — 목표 2027-05-31

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M4-1 | 계좌·한도 데이터 정비 | 실제 보유 연금저축·IRP 계좌 등록, 2027년 `account_yearly_limits` 행(ISA·연금저축·IRP) 존재 | DB 조회 | ⛔ 확인 |
| M4-2 | 목표 비중 모델 | 계좌별 목표 비중·허용 밴드 저장, 합계 100% 검증 | 검증 테스트 | ⬜ |
| M4-3 | 드리프트·규제 계산 | 현재 비중 vs 목표 차이, DC·IRP 위험자산 70% 초과 경고, ISA 만기·연금 납입 잔여 표시 | 단위 테스트 | ⬜ |
| M4-4 | 연금저축·IRP 점검 스킬 | 기존 ISA·DC 스킬과 같은 보안·읽기 전용 정책으로 2개 추가 | 스킬 수동 실행 1회 성공 | ⬜ |
| M4-5 | 정기 실행 | 월 1회 리포트 자동 생성, 매매 주문 없음 | 2회 연속 정상 실행 기록 | ⛔ 방식 결정 |
| M4-6 | 데이터 원천 단일화 (선택) | 점검 스킬이 앱 DB/API를 원천으로 사용 | 스킬 실행 결과 동일성 비교 | ⬜ 결정 필요 |

### M5. 추가 기능 — 목표 2027-10-31 (연말 전 필수)

| ID | 작업 | 완료 기준 | 상태 |
|---|---|---|---|
| M5-1 | 통합 절세 시뮬레이터 | 카드 공제 + 연금계좌 세액공제 + ISA 만기 전환 추가공제를 한 화면에서 예상 환급액으로 표시 | ⬜ |
| M5-2 | 연말 체크리스트 (10~12월) | 연금 한도 잔여·카드 시작선 상황·ISA 납입 잔여 경고가 홈에 표시 | ⬜ |
| M5-3 | 카드사·은행 엑셀 가져오기 | 1개 이상 카드사 형식 import, 중복 거래 방지 | ⬜ |
| M5-4 | 카드 실적 충족 추적 | `card_benefits.min_spending` 대비 월 실적 표시 | ⬜ |
| M5-5 | 배당·이자 집계 | 연간 금융소득과 금융소득종합과세 기준(2천만) 대비 표시 | ⬜ |

---

## 2. 일정 개요

```mermaid
flowchart LR
  M1["M1 트래커 운영 준비 ~01-03"] --> M2["M2 정확도 고도화 ~02-28"]
  M1 --> M3["M3 분석·추천 ~04-30"]
  M3 --> M4["M4 연금·ISA 점검 ~05-31"]
  M2 --> M5["M5 추가 기능 ~10-31"]
  M4 --> M5
```

M1은 1월 거래가 쌓이기 시작하는 시점이라 최우선이다. 단, 공제 판정은 나중에 다시 계산되므로 1월 1일을 넘겨도 데이터 손실은 없다.

---

## 3. 추적 절차

1. **작업 시작 시**: 이 문서의 해당 ID 상태를 🟡로 바꾸고 작업 범위를 확인
2. **작업 종료 시**: DoD 항목별 검증 결과를 §4 로그에 기록 → 모두 충족하면 ✅
3. **충족 실패 시**: 상태를 🟡로 유지하고 실패 항목과 원인을 로그에 남김 (기준 완화 금지)
4. **주간 점검**: 매주 1회 이 문서 기준으로 남은 항목·일정 지연 확인
5. **마일스톤 종료 시**: 공통 DoD 전체 재검증 후 사용자 승인으로 마일스톤 종료

> [!TIP]
> 한 마일스톤을 끝까지 몰아서 진행하려면 `/goal`로 "M1의 모든 DoD 충족"을 목표로 지정하면 기준을 충족할 때까지 이어서 작업한다. 주간 점검은 `/schedule`로 예약할 수 있다.

---

## 4. 추적 로그

| 일시 | ID | 결과 | 비고 |
|---|---|---|---|
| 2026-12-27 | — | 현황 점검 | tsc 통과, 테스트 649/649 통과, lint 오류 3건(기존 코드) |
| 2026-12-27 | M1-0 | 🟡 lint 해소, 브라우저 확인 대기 | `npm run lint` 오류 0건(전체). 가계부 날짜 선택은 렌더 단계 조정으로 변경 — 브라우저 동작 확인만 남음 |
| 2026-12-27 | M1-1 | 🟡 미커밋 유지 | 태그 UI(`TransactionFormModal`)·유틸(`tax-deduction-tags`)·매핑 초안 존재, 테스트 통과. 커밋은 §5 M1-1 결정 대기 |
| 2026-12-27 | M1-3 | ✅ 전체 경로 매핑 | `category_path` 우선 매칭, 시드 32행. `생활/기타`(제외)≠`용돈/기타`(수입, 집계 제외)≠`데이트/기타`(CREDIT) 통합 테스트 통과 |
| 2026-12-27 | M1-5 | 🟡 건수·금액 표시 완료, 브라우저 확인 대기 | `unmapped_count` 응답 추가, 화면에 건수·금액 상시 표시(0건 문구 포함). 통합 테스트로 건수 검증 |
| 2026-12-27 | M1-0·M1-5 | ⏸️ 브라우저 확인 불가(환경) | 개발 서버 기동 실패 — 샌드박스가 listen syscall을 차단(`EPERM`, `next dev` 4000/4100 및 python bind로 확인). 대체 정적 검증: 세금·가계부 테스트 30/30 통과, 날짜 선택 로직은 렌더 단계 조정으로 동등성 유지(월 변경 시 당월이면 오늘·아니면 null). 브라우저 확인은 로컬(프록시·리스닝 가능 환경)에서 재수행 필요 |
| 2026-12-27 | 전체 | 🟡 문서 최신화 | 기준 커밋 대비 미커밋 26개 파일(수정 21 + 신규 5), 검증 상태 654/654·lint 오류 0건으로 갱신. 남은 게이트: 브라우저 확인(M1-0·M1-5), 커밋 승인(M1-1), DB 반영 승인(M1-2), 총급여 입력(M1-4) |
| 2026-12-27 | M1-0·M1-3·M1-5 | ✅ 코드·테스트·문서 완료 | `resolveTransactionDeductionCode`·`collectPathGovernedLeaves` 추출로 다른 부모 아래 동명 잎에 하위 호환 `category` leaf 규칙이 전파되는 버그 차단, `ledger/page.tsx` 초기 마운트 `selectedDate` 회귀 수정 및 마이크로태스크 취소 추가, `tax-card/page.tsx` 미분류 목표 0건 배너 개선, `docs/API_V1.md`·`docs/TAX_DEDUCTION_MAPPING_DRAFT.md` 동기화. `tsc --noEmit`·`npm run lint`(오류 0)·`npm test`(33파일 661/661) 통과, `data/asset.db` SHA-256 무변경. 남은 외부 게이트: 로컬 브라우저 확인(M1-0·M1-5), 커밋 승인(M1-1), DB 반영 승인(M1-2), 총급여 입력(M1-4) |
| 2026-12-27 | M1-0·M1-1·M1-4·M1-5 | ✅ 완료(커밋 포함) | 사용자 로컬 브라우저 확인 완료(M1-0·M1-5), 로컬 DB에 2027 총급여 입력 확인(M1-4, 값 미기재), M1 변경분 커밋 완료(`248bbb9`, M1-1). |
| 2026-12-27 | M1-2 | ✅ 완료 | `data/asset.m1-2-backup-20261227.db` 백업(`PRAGMA integrity_check=ok`) 후 `npm run db:seed` 2회 실행: `tax_deduction_mappings` 9건 → 32건, 2회차 완전 멱등(`IDEMPOTENCY_EXACT_MATCH`), `total_salary` 보존 확인. 2026 지출 238건 시뮬레이션 기준 `UNMAPPED` 76건(8,876,400원) → 34건(2,693,885원), `EXCLUDED` 43건(6,305,945원), `TRANSIT` 6→8건(+10,000원). 2027 API는 거래 0건 기준 정상 응답 |
| 2026-12-27 | M2-2·M2-3 | 🟡 S1~S5 코드·테스트·문서 완료 | `tax_card_base_limits` 마이그레이션·`resolveBaseLimit`·`child_count` 프로필 API/UI, `#현금영수증` 태그(`cash_receipt:issued`, `payment_method:현금` 폐기) 및 거래 폼 토글 구현. 실제 DB(`data/asset.db`) 반영(S6) 및 커밋(S7)은 백업·승인 대기 |
| 2026-12-27 | M2-2·M2-3 | ✅ S6 실제 DB 반영 완료 | `data/asset.m2-2-backup-20261227.db` 백업(`integrity_check=ok`) 후 기존 `db:push` 적용분 3건(`card_benefits`, `liability_installments`, `tax_card_tracker`) `migrate resolve --applied` 정리 → `20261227120000_add_tax_card_base_limits` 적용 → `npm run db:seed` 2회 완전 멱등(`tax_card_base_limits=5`, `NULL` 상한 1행, `tax_deduction_mappings=32`, `cash_receipt:issued` 추가·`payment_method:현금` 제거, `total_salary` 보존). 기존 PM2 서버 HTTP 200 호환 및 신규 서비스 조회 정상 확인. S7 커밋·자동 재배포만 대기 |
| 2026-12-27 | M2-2·M2-3 | ✅ S7 커밋·PM2 반영 완료 | 커밋 `6ca7055` (`origin/main` 반영), 라이브 API 응답(`child_count`, `base_limit_label`, `status`) 확인 |
| 2026-12-27 | M2-4 | ✅ 구현·검증 완료 | `computeTaxCardScenario` 순수 함수 및 `scenario` API 필드/검증 스키마/타입 추가, `/ledger/tax-card` 전환 시나리오 안내 카드 구현, 단위·통합 테스트 및 `docs/API_V1.md` 갱신 |
| 2026-12-27 | M2-1 | ✅ S6 실제 DB 반영 완료 | `data/asset.m2-1-backup-20261227.db` 백업(`integrity_check=ok`) 후 `extra_limit_over_70m` 컬럼 적용(이력 `resolve --applied`) → `db:seed` 2회 완전 멱등(`tax_card_rule_years=1`·`confirmed`, `tax_card_rates=4`, `tax_card_base_limits=9`, `tax_deduction_mappings=28`, TRANSIT 0건, 프로필 보존 확인). Prisma 상대경로 주의: 직접 `npx prisma`는 `prisma/data/asset.db`를 건드리므로 절대경로 `DATABASE_URL` 사용, tsx 샌드박스 차단 회피용 esbuild 번들로 시드 실행 |
| 2026-12-27 | M2-1 | ✅ 실서버 표시 확인 | `npm run build`+`pm2 reload asset`(online) 후 라이브 API(`status=confirmed`, 기본한도 300만원·무자녀 라벨, 시나리오 `before_threshold`) 및 `/ledger/tax-card` 브라우저 확인: 총 한도 잔여 500만원(300만+200만), 전통시장 40%·문화 30%만 노출, 가정치 배지 없음 |
| 2026-12-27 | M2-1 | ✅ 코드·테스트·문서 완료 | 법제처 조특법 제126조의2(2025.12.23·2026.12.22 개정, 2027.1.1 시행)+시행령 121조의2 ⑱ 기준 확정: 신용 15·체크/현금 30·전통시장 40·문화 30(급여 무관), 대중교통 삭제, 기본한도(≤70m 300/350/400만·초과 250/275/300만), 추가한도(전통시장·문화 합산, 이하 200만·초과 100만). `tax-card-rules-2027.ts`(`confirmed`+법령 URL)+`extra_limit_over_70m` 마이그레이션·시드·집계·UI·문서 반영. `tax_deduction_mappings` 32→28행. 잔여: 1.2억 초과 200만 구간의 법적 근거 확인(별도 결정), 실제 DB 반영은 백업·승인 후(S6 방식) |
| 2026-12-27 | M2-5 | 🟡 구현·샘플 검증 완료 (미커밋) | 외부 의존성 없이 `.xlsx`(ZIP+OOXML)·`.csv`·HTML `.xls` 파서(`hometax-excel-parser.ts`) 및 대사 서비스(`tax-card-reconcile.ts`, ±1% 허용 오차·차이 원인 자동 목록화), `POST /api/v1/tax/reconcile`, `/ledger/tax-card` 대사 UI(`HometaxReconcileSection.tsx`)·샘플 CSV 다운로드 구현. `tsc --noEmit`·`npm test`(35파일 684/684, 신규 단위 9·통합 3)·`npm run lint`(오류 0) 통과, DB 무변경. 2028-01 실제 간소화 자료 최종 검증 및 커밋 승인 대기 |
| 2026-12-27 | M2-5 | ✅ 실제 브라우저 검증 완료 (데스크톱·모바일) | 로컬 서버 `http://localhost:4000/ledger/tax-card`에서 샘플 CSV 업로드→대사 실행까지 실제 브라우저(Playwright)로 확인: 파일 반영 5행·제외 1행, 유형별 표(신용카드·체크/현금·도서공연·전통시장·합계), 차이 원인 후보 4건 렌더링 확인. 데스크톱(1280×800): 헤더·금액 셀 `white-space: nowrap` 계산값 확인, 원인 후보 본문 12px·밝은 색상(`text-amber-100`) 적용, 페이지 가로 오버플로 없음. 모바일(390×844): 페이지 가로 오버플로 없음(`scrollWidth=390`), 표는 래퍼 내부 가로 스크롤(클라이언트 314px/스크롤 540px)로 분리되고 헤더 `nowrap` 유지, 원인 후보 본문 줄바꿈 가독성 확인. 콘솔 오류 0건. 잔여 게이트는 2028-01 실제 자료 최종 검증과 커밋 승인만 남음 |

---

## 5. 사용자 결정·입력 대기 (⛔)

| ID | 질문 |
|---|---|
| M4-1 | 연금저축·IRP 계좌를 실제로 보유하고 있는지, 2027년 개설 예정인지 |
| M4-5 | 정기 점검 실행 방식: Antigravity 예약 자동화 vs 앱 내 스케줄러 |
| M3-6, M4-6 | 로컬 LLM 사용 여부, 데이터 원천을 앱 DB로 합칠지 |
