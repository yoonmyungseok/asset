# 모임통장 공동 체크카드(`is_group_card` · `exclude_from_stats`) 상세 설계안

- 대상: 본인 명의 모임통장 공동 체크카드(예: 토스뱅크 모임카드)의 가계부 지출 제외 및 연말정산 소득공제 반영
- 기준: [DATABASE.md](DATABASE.md), [API_V1.md](API_V1.md), [TAX_DEDUCTION_MAPPING.md](TAX_DEDUCTION_MAPPING.md), [dutch_pay_linked_transaction_design.md](archive/dutch_pay_linked_transaction_design.md)
- 상태: **S1~S6 구현·운영 DB 마이그레이션·배포 완료**

---

## 1. 배경 및 확정 요구사항

### 1.1 도메인 배경

토스뱅크 모임통장 등은 모임장뿐 아니라 **공동모임장**도 각자 **본인 명의의 모임카드(체크카드)**를 발급받아 모임통장에서 바로 출금해 결제할 수 있다.
국세청 신용·체크카드 소득공제는 출금 계좌가 아니라 **카드 발급 명의자** 기준으로 집계되어 홈택스 연말정산 간소화 서비스에 자동 반영된다(`DEBIT_CASH` 30%, 총급여 25% 초과분 대상).

### 1.2 확정된 운영 전제

1. **잔액 추적 범위 (A안)**: 모임통장 잔액 자체는 앱에서 관리하지 않고, **내 명의 모임카드의 승인 내역과 연말정산 소득공제만 기록**한다.
2. **카드 성격**: **모임통장에서 바로 출금되는 공동 체크카드**이다.
   - 내 몫을 모임통장에 넣는 **회비 이체**는 기존처럼 `내 계좌 → 모임통장` 일반 `expense`(계좌이체, `#현금영수증` 미발급 시 공제 제외)로 기록해 실제 소비를 반영한다.
   - 모임카드로 결제한 건은 **가계부 지출·예산·카테고리·적자·현금흐름에서 제외**하되, **연말정산 카드 트래커와 홈택스 대사에는 결제액 전액 포함**한다.

> [!NOTE]
> 세법 원칙상 사적 모임·타인 회비 결제분을 본인 소득공제에 포함하는 데에는 해석상 쟁점이 있으나, 국세청 홈택스 간소화 자료에는 카드 명의자 기준으로 자동 집계된다. 따라서 본 설계는 홈택스 대사 정합성을 유지하되, 연말정산 화면에 **지출 제외(모임카드) 포함액**을 별도 배지로 분리 표시해 사용자가 세무 판단 시 즉시 구분할 수 있게 한다.

### 1.3 현행 코드의 충돌 지점

| 영역 | 현행 동작 및 근거 | 모임카드 기록 시 문제 |
|---|---|---|
| **연말정산 집계** | [tax-card-tracker.ts](../src/lib/services/tax-card-tracker.ts)가 `type: "expense"`만 조회 | `transfer`·`reimbursement_out`으로 넣으면 소득공제에서 누락 |
| **지출·예산·분석** | [summary/route.ts](../src/app/api/v1/ledger-transactions/summary/route.ts), [budgets.ts](../src/lib/services/budgets.ts), [ledger-comparison.ts](../src/lib/services/ledger-comparison.ts), 대시보드 API가 `type: "expense"` 전체를 집계 | `expense`로 넣으면 내 지출·예산·카테고리·현금흐름이 부풀려짐 |
| **체크카드 계좌 연결** | [card-payments.ts](../src/lib/services/card-payments.ts), [cards/route.ts](../src/app/api/v1/cards/route.ts)가 `card_type = "debit"`에 활성 `linked_account_id`를 필수 요구하고 결제 시 `cash_balance` 차감 | 모임통장을 일반 계좌로 등록하면 타인 회비 잔액까지 내 순자산에 혼입 |

---

## 2. 확정 설계 원칙

| 항목 | 결정 | 이유 |
|---|---|---|
| **카드 속성** | `Card`에 `is_group_card Boolean @default(false)` 추가 | 체크카드 중 모임통장 공동 체크카드를 명시적으로 식별 |
| **계좌 연결 완화 (A안)** | `card_type = "debit"` AND `is_group_card = true`이면 `linked_account_id = null` 허용 및 강제, 결제·수정·삭제 시 계좌 잔액 변동 생략 | 모임통장을 `Account`로 등록하지 않아 타인 회비의 순자산 혼입 원천 차단 |
| **거래 속성** | `LedgerTransaction`에 `exclude_from_stats Boolean @default(false)` 추가 | `type = "expense"`를 유지해 기존 연말정산 카테고리·태그·매핑 규칙을 100% 재사용하면서 가계부 지출 집계에서만 깔끔하게 분리 |
| **자동 기본값** | `is_group_card = true` 카드로 거래 생성 시 `exclude_from_stats` 미지정이면 서버·UI 모두 `true` 자동 설정 | 입력 실수로 모임카드 결제가 내 지출에 섞이는 사고 방지 |
| **연말정산·홈택스 대사** | `tax-card-tracker.ts`는 `exclude_from_stats` 여부와 무관하게 `type = "expense"` 전체를 공제 규칙에 따라 집계 | 홈택스 간소화 자료(`POST /api/v1/tax/reconcile`)와 100% 일치. 카테고리 `EXCLUDED`(관리비·세금·보험 등) 규칙도 동일 적용 |
| **더치페이 정산과의 경계** | `exclude_from_stats = true` 거래에는 `reimbursement_in` 원거래 연결 차단 (`400`) | 이미 지출에서 제외된 거래에 정산 차감을 걸면 의미가 충돌. "내 돈으로 선결제 후 모임통장에서 환급"은 일반 카드(`exclude_from_stats = false`) + `reimbursement_in` 연결로 처리 |
| **고정비 정규화** | `exclude_from_stats = true` 거래는 `is_fixed = false`로 강제 | 고정비·변동비 비율 왜곡 방지 |

---

## 3. 데이터 모델 및 마이그레이션

### 3.1 Prisma 스키마 변경안

파일: [prisma/schema.prisma](../prisma/schema.prisma)

```prisma
model Card {
  id                    Int      @id @default(autoincrement())
  name                  String
  card_type             String
  is_group_card         Boolean  @default(false)
  institution           String?
  last_four             String?
  linked_account_id     Int?
  linked_liability_id   Int?
  settlement_account_id Int?
  due_day               Int?
  is_active             Boolean  @default(true)
  created_at            DateTime @default(now())

  // ... 기존 관계 동일
  @@map("cards")
}

model LedgerTransaction {
  id                    Int      @id @default(autoincrement())
  transaction_date      DateTime
  type                  String
  amount                Decimal
  category_id           Int
  payment_method_id     Int?
  account_id            Int?
  to_account_id         Int?
  card_id               Int?
  linked_transaction_id Int?
  merchant              String?
  memo                  String?
  is_fixed              Boolean  @default(false)
  exclude_from_stats    Boolean  @default(false)
  created_at            DateTime @default(now())

  // ... 기존 관계·인덱스 동일
  @@index([linked_transaction_id])
  @@map("ledger_transactions")
}
```

### 3.2 SQLite 마이그레이션 주의사항

- **실행 도구**: 반드시 `npm run db:migrate` 사용 (`npx prisma` 직접 실행 금지 — [DATABASE.md](DATABASE.md) 규칙).
- **SQL 안전성**: 두 컬럼 모두 외래키가 없는 `BOOLEAN NOT NULL DEFAULT false` 추가형 컬럼이므로 SQLite에서 테이블 재생성 없이 단순 `ALTER TABLE ... ADD COLUMN` SQL이 생성된다. 생성된 SQL을 테스트 DB에서 선행 검증한다.
- **기존 데이터 호환**: 기존 모든 `cards`의 `is_group_card`와 `ledger_transactions`의 `exclude_from_stats`는 `false`로 채워지며, 별도 백필이 필요 없다.

---

## 4. 집계 및 계산 규칙 (전수 영향 매트릭스)

모든 `type: "expense"` 참조 지점을 **지출 통계(제외)**와 **연말정산·대사(포함)** 두 축으로 엄격히 구분한다.

### 4.1 `exclude_from_stats = false` 필터를 적용하는 지점 (지출 통계 제외)

| 레이어 / 파일 | 대상 함수·쿼리 | 변경 내용 |
|---|---|---|
| [ledger-comparison.ts](../src/lib/services/ledger-comparison.ts) | `aggregateMonthExpenseBreakdown`, `aggregateMonthLedgerTotals`, `loadSettlementTransactionsForRange`, `computeLinkedNetExpenseBreakdown` | `expense` 조회·집계 시 `exclude_from_stats: false` 적용 (`gross_expense`, `net_expense`, `by_category`, `fixed/variable` 일괄 제외) |
| [budgets.ts](../src/lib/services/budgets.ts) | `getBudgetPerformance` (`basis=gross`·`net`) | 카테고리별 `spent` 집계 시 `exclude_from_stats: false` 적용 |
| [deficit-response.ts](../src/lib/services/deficit-response.ts) | `sumExpenses` 및 3개월 평균·예산 초과·고정비 집계 | `type: "expense", exclude_from_stats: false` 적용 |
| [summary/route.ts](../src/app/api/v1/ledger-transactions/summary/route.ts) | `total_expense`, `by_category`, `by_category_net`, `by_card` | `linkedBreakdown` 연동 + `cardGroups` `groupBy`에 `exclude_from_stats: false` 적용 |
| [dashboard/overview/route.ts](../src/app/api/v1/dashboard/overview/route.ts) | 당월 지출 `expenseAgg` | `where`에 `exclude_from_stats: false` 추가 |
| [dashboard/cashflow-trend/route.ts](../src/app/api/v1/dashboard/cashflow-trend/route.ts) | 최근 N개월 지출 `expenseAgg` | `where`에 `exclude_from_stats: false` 추가 |
| [dashboard-insights.ts](../src/lib/services/dashboard-insights.ts) | `sumExpensesForRecentMonths` | 비상금 산정용 평균 월 지출 집계에 `exclude_from_stats: false` 추가 |
| [utils/ledger.ts](../src/lib/utils/ledger.ts) | `aggregateDailyTotals` | `tx.type === 'expense' && !tx.exclude_from_stats`만 일별 지출 합계에 합산 |
| [LedgerTransactionGroup.tsx](../src/components/ledger/LedgerTransactionGroup.tsx) | 일별 그룹 지출 소계 | `t.type === 'expense' && !t.exclude_from_stats`만 합산 |
| [asset-report-builder.ts](../src/lib/ai/asset-report-builder.ts) | AI 월간·자산 보고서 지출 및 카드 사용액 집계 | `exclude_from_stats: false` 추가 (모임카드 결제가 과소비로 오판되지 않도록 보호) |

### 4.2 `exclude_from_stats = true`를 **포함**하는 지점 (연말정산·대사)

| 레이어 / 파일 | 대상 함수 | 동작 |
|---|---|---|
| [tax-card-tracker.ts](../src/lib/services/tax-card-tracker.ts) | `getTaxCardTracker` | `type: "expense"` 전체 조회 유지 (`exclude_from_stats` 필터 없음). 단, `tx.exclude_from_stats === true`이면서 공제 대상(`code !== "EXCLUDED" && code !== null`)인 거래의 합계·건수를 `excluded_stats_eligible_total`, `excluded_stats_eligible_count`로 별도 집계해 응답에 포함 |
| [tax-card-reconcile.ts](../src/lib/services/tax-card-reconcile.ts) | `reconcileTaxCardWithHometax` | `getTaxCardTracker` 결과를 그대로 비교하므로 모임카드 결제액이 홈택스 `DEBIT_CASH`와 자동 대사됨 |

### 4.3 잔액 무영향 처리 (체크카드 결제·수정·삭제)

| 파일 | 대상 함수 | 변경 내용 |
|---|---|---|
| [card-payments.ts](../src/lib/services/card-payments.ts) | `validateCardForExpense` | `card.card_type === "debit"`일 때 `card.is_group_card === true`이면 `linked_account_id === null` 허용. 일반 체크카드(`is_group_card === false`)는 기존대로 활성 `linked_account_id` 필수 |
| [card-payments.ts](../src/lib/services/card-payments.ts) | `applyCardExpense`, `reverseCardExpense` | `card.card_type === "debit" && card.is_group_card`이면 `cash_balance` 차감·복원 없이 즉시 `return null` / `return` |
| [card-payments.ts](../src/lib/services/card-payments.ts) | `resolveAccountIdForCard` | `card.card_type === "debit"`일 때 `card.is_group_card`이면 `null` 반환(기존 `card.linked_account_id`가 `null`이므로 자연스럽게 `null`) |

### 4.4 대표 시나리오 검증 예시

| 시나리오 | 기록 내역 | 가계부 지출 (`gross`/`net`) | 내 계좌 잔액 | 연말정산 (`DEBIT_CASH`) |
|---|---|---|---|---|
| **① 회비 이체 + 모임카드 결제** | (1) 내 계좌 → 모임통장 200,000원 (`expense`, 계좌이체, `exclude_from_stats=false`)<br>(2) 모임카드로 식비 80,000원 (`expense`, 모임카드, `exclude_from_stats=true`) | **200,000원** (이중 지출 없음) | **-200,000원** (모임카드 결제 시 추가 차감 없음) | **80,000원** (회비 이체는 계좌이체라 미포함, 모임카드 결제만 반영) |
| **② 모임카드로 공제 제외 항목 결제** | 모임카드로 관리비 50,000원 (`expense`, `주거/관리비`, `exclude_from_stats=true`) | **0원** | 변동 없음 | **0원** (`주거/관리비 → EXCLUDED` 우선 적용) |
| **③ 모임카드로 전통시장 결제** | 모임카드로 장보기 30,000원 (`expense`, `#전통시장`, `exclude_from_stats=true`) | **0원** | 변동 없음 | **전통시장(40%) 30,000원** (태그 우선순위 그대로 작동) |
| **④ 일반 개인 체크카드 결제** | 개인 체크카드 15,000원 (`expense`, `exclude_from_stats=false`) | **15,000원** | **-15,000원** | **15,000원** (기존과 100% 동일) |

---

## 5. 검증·예외 조건 및 경계 케이스

### 5.1 카드 생성/수정 검증 (`POST /api/v1/cards`, `PATCH /api/v1/cards/[cardId]`)

| 상황 | 처리 (HTTP 상태) | 설명 |
|---|---|---|
| `card_type === "credit"`에 `is_group_card: true` 지정 | `400` | "모임통장 공동 카드는 체크카드만 등록할 수 있습니다." |
| `card_type === "debit"` + `is_group_card: true`에 `linked_account_id`를 함께 지정 | `400` | "모임통장 공동 체크카드는 계좌를 연결할 수 없습니다." (잔액 혼선 원천 차단) |
| `card_type === "debit"` + `is_group_card: false`에 `linked_account_id` 누락 | `400` | 기존 유지: "체크카드는 연결 계좌가 필요합니다." |
| 이미 거래가 1건 이상 연결된 카드의 `is_group_card` 변경 (`PATCH`) | `409` | "거래 내역이 있는 카드는 모임카드 여부를 변경할 수 없습니다." (과거 거래의 잔액 정합성 보호) |
| 거래가 없는 카드의 `is_group_card` 변경 (`PATCH`) | 허용 (`200`) | `true`로 전환 시 `linked_account_id: null` 정리, `false`로 전환 시 유효한 `linked_account_id` 필수 검증 |

### 5.2 거래 생성/수정 검증 (`ledger-transactions.ts`)

| 상황 | 처리 (HTTP 상태) | 설명 |
|---|---|---|
| `type !== "expense"`에 `exclude_from_stats: true` 지정 | `400` | "지출 제외 설정은 지출(expense) 거래에만 적용할 수 있습니다." |
| `is_group_card: true` 카드로 `expense` 생성 시 `exclude_from_stats` 미지정 | 자동 `true` | 서버 기본값 보정 (API 직접 호출 시에도 안전) |
| `is_group_card: true` 카드 거래에 `account_id` 지정 | `null` 무시/차단 (`400` 또는 `null` 정규화) | 모임카드는 연결 계좌가 없으므로 `account_id = null`로 저장해 계좌 최근 거래 목록에 오노출 방지 |
| `reimbursement_in`의 `linked_transaction_id`가 `exclude_from_stats === true`인 원거래를 참조 | `400` | "지출 제외 거래에는 정산 입금을 연결할 수 없습니다." |
| 이미 `settlements`가 연결된 `expense` 거래를 `exclude_from_stats: true`로 수정 | `409` | "정산 입금이 연결된 거래는 지출 제외로 전환할 수 없습니다. 연결을 해제한 뒤 변경해 주세요." |
| `exclude_from_stats: true` 거래에 `is_fixed: true` 전달 | `false` 정규화 | 고정비 집계 왜곡 방지 |
| 모임카드 거래 수정/삭제 | 잔액 변동 0 | `applyCardExpense`/`reverseCardExpense` 모두 no-op. 기존 일반 카드 ↔ 모임카드 간 변경 시에도 이전 카드만 복원/신규 카드만 차감되어 정확히 동작 |

### 5.3 무영향 보장 항목

- 기존 일반 체크카드·신용카드 결제 및 계좌 잔액/카드 부채 변동
- 카드대금 납부(`card_bill_payment`)
- 더치페이 원거래 연결(`linked_transaction_id`) 및 기존 미연결 fallback(G3)
- 투자 계좌·순자산 스냅샷(`DailySnapshot`, `AccountSnapshot`)
- 건강 도메인(`/api/*`, `src/lib/care/*`)

---

## 6. API · 타입 · UI 변경 범위

### 6.1 API 변경안

| 엔드포인트 | 변경 내용 | 하위 호환 |
|---|---|---|
| `GET /api/v1/cards` | 각 항목에 `is_group_card: boolean` 추가 | 필드 추가 (호환) |
| `POST /api/v1/cards` | `is_group_card?: boolean` (기본 `false`) 허용, §5.1 검증 적용 | 선택 필드 (호환) |
| `PATCH /api/v1/cards/[cardId]` | `is_group_card?: boolean` 허용, §5.1 검증 적용 | 선택 필드 (호환) |
| `GET /api/v1/ledger-transactions` | 각 항목에 `exclude_from_stats: boolean` 및 `card.is_group_card` 추가 | 필드 추가 (호환) |
| `POST /api/v1/ledger-transactions` | `exclude_from_stats?: boolean` 허용 (모임카드 선택 시 미지정이면 `true`, 그 외 기본 `false`) | 선택 필드 (호환) |
| `PATCH /api/v1/ledger-transactions/[transactionId]` | `exclude_from_stats?: boolean` 허용, §5.2 검증 적용 | 선택 필드 (호환) |
| `GET /api/v1/tax/card-tracker` | `excluded_stats_eligible_total: string`, `excluded_stats_eligible_count: number` 추가 | 필드 추가 (호환) |
| `GET /api/v1/ledger-transactions/summary`, `GET /api/v1/budgets`, `GET /api/v1/dashboard/overview`, `GET /api/v1/dashboard/cashflow-trend` | 응답 스키마 변경 없음, 집계 쿼리에 `exclude_from_stats: false` 반영 | 완전 호환 |

### 6.2 UI/UX 변경안

1. **카드 관리** ([settings/[[...slug]]/page.tsx](../src/app/settings/%5B%5B...slug%5D%5D/page.tsx), [cards/page.tsx](../src/app/cards/page.tsx)):
   - 체크카드(`debit`) 등록/수정 폼에 **"모임통장 공동 체크카드 (계좌 잔액 미연동 · 지출 제외)"** 체크박스 추가.
   - 체크 시 연결 계좌 선택 드롭다운을 비활성화하고 안내 문구(*"모임통장 잔액은 추적하지 않으며, 결제 시 지출에서 제외되고 연말정산 소득공제만 반영됩니다."*) 표시.
   - 카드 목록 행에 `모임카드` 배지 표시 (`연결 계좌: 모임통장 (미연동)`).
2. **거래 입력/수정 모달** ([TransactionFormModal.tsx](../src/components/ledger/TransactionFormModal.tsx)):
   - `expense` 유형에서 `is_group_card = true`인 카드를 선택하면 **"지출 통계 제외 (소득공제만 반영)"** 체크박스를 자동으로 체크하고, 고정비 체크박스를 비활성화한다.
   - 일반 거래에서도 사용자가 필요 시 `지출 통계 제외` 토글 가능(단, 모임카드 선택 시 안내 배너로 동작을 명확히 설명).
   - `reimbursement_in` 원거래 연결 드롭다운 목록에서 `exclude_from_stats === true`인 거래를 제외한다.
3. **가계부 거래 목록** ([LedgerTransactionGroup.tsx](../src/components/ledger/LedgerTransactionGroup.tsx), [ledger/page.tsx](../src/app/ledger/page.tsx)):
   - `exclude_from_stats === true` 행에 **`지출 제외 · 소득공제`** 배지 표시, 금액은 회색/중립 톤으로 구분.
   - 해당 행의 금액은 일별 지출 소계 및 캘린더 일별 지출 합계에서 제외.
   - `[정산 받기]` 액션 버튼 미노출.
4. **연말정산 카드 트래커** ([ledger/tax-card/page.tsx](../src/app/ledger/tax-card/page.tsx)):
   - `excluded_stats_eligible_count > 0`일 때 상단 요약 카드(공제 대상 사용액 영역)에 **`모임카드(지출 제외) 포함 X원 (N건)`** 보조 배지 표시.
   - 보조 설명 1줄: *"모임통장 공동 체크카드 결제분은 가계부 지출 합계에는 빠지지만 본인 명의 카드 사용분으로 홈택스 대사 및 공제 집계에 포함됩니다."*

### 6.3 예상 영향 파일 목록

| 레이어 | 파일 |
|---|---|
| 스키마 | `prisma/schema.prisma`, `prisma/migrations/<timestamp>_add_group_card_and_exclude_from_stats/migration.sql` |
| 검증·직렬화·타입 | `src/lib/validations/card.ts`, `src/lib/validations/ledger.ts`, `src/lib/api/serializers.ts`, `src/types/api.ts` |
| 서비스 | `src/lib/services/card-payments.ts`, `src/lib/services/ledger-transactions.ts`, `src/lib/services/ledger-comparison.ts`, `src/lib/services/budgets.ts`, `src/lib/services/deficit-response.ts`, `src/lib/services/dashboard-insights.ts`, `src/lib/services/tax-card-tracker.ts`, `src/lib/ai/asset-report-builder.ts` |
| 유틸 | `src/lib/utils/ledger.ts` |
| API 라우트 | `src/app/api/v1/cards/route.ts`, `src/app/api/v1/cards/[cardId]/route.ts`, `src/app/api/v1/ledger-transactions/summary/route.ts`, `src/app/api/v1/dashboard/overview/route.ts`, `src/app/api/v1/dashboard/cashflow-trend/route.ts` |
| UI | `src/app/settings/[[...slug]]/page.tsx`, `src/app/cards/page.tsx`, `src/components/ledger/TransactionFormModal.tsx`, `src/components/ledger/LedgerTransactionGroup.tsx`, `src/app/ledger/tax-card/page.tsx` |
| 문서 | `docs/DATABASE.md`, `docs/API_V1.md`, `docs/DECISIONS.md` (구현 완료 시 현행화) |

---

## 7. 테스트 계획

| 구분 | 테스트 항목 |
|---|---|
| **단위 (`ledger-comparison` · `budgets` · `deficit-response` · `ledger` 유틸)** | `exclude_from_stats = true` 거래가 `gross_expense`, `net_expense`, `by_category`, `budgets(gross/net)`, `deficit-response`, `aggregateDailyTotals`에서 모두 0원 처리되는지 검증 |
| **단위 (`tax-card-tracker` · `tax-card-reconcile`)** | `exclude_from_stats = true` + 모임 체크카드 거래가 `DEBIT_CASH`(30%)·`MARKET`(40%, `#전통시장` 태그)·`EXCLUDED`(관리비/세금) 규칙을 정상 적용받고, `excluded_stats_eligible_total`/`count`가 정확히 산출되는지 검증. 홈택스 대사 일치 확인 |
| **통합 (카드 CRUD)** | 모임 체크카드(`linked_account_id: null`) 생성 `201`, 신용카드 `is_group_card: true` `400`, 모임 체크카드에 계좌 지정 `400`, 일반 체크카드 계좌 누락 `400`, 거래 존재 카드의 `is_group_card` 변경 `409` |
| **통합 (거래 CRUD + 잔액 무영향)** | 모임카드 결제 시 `exclude_from_stats` 자동 `true`·`account_id: null`·계좌 잔액 무변동, 일반 카드 ↔ 모임카드 전환 수정 시 잔액 복원/차감 정확성, 비지출 유형 `exclude_from_stats: true` `400`, `exclude_from_stats: true` 거래에 `reimbursement_in` 연결 `400`, 정산 연결된 거래를 `exclude_from_stats: true` 전환 `409` |
| **통합 (대시보드·요약 회귀)** | `summary`, `budgets`, `dashboard/overview`, `dashboard/cashflow-trend`에서 모임카드 결제가 지출·카드별 지출·현금흐름에서 제외되고 기존 일반 거래 테스트 전량 통과 |
| **UI 검증** | 설정 모임카드 토글·연결 계좌 비활성화, 거래 모달 모임카드 선택 시 자동 체크, 거래 목록 `지출 제외 · 소득공제` 배지 및 일별 합계 제외, `/ledger/tax-card` 모임카드 포함 배지 표시 |

---

## 8. 단계별 구현 및 배포·롤백 절차

| 단계 | 작업 | 완료 기준 |
|---|---|---|
| **S1** | `prisma/schema.prisma` 수정 및 마이그레이션 SQL 생성 (격리 테스트 DB에서만 적용, 운영 DB 미적용) | ✅ 완료 — `20270102142305_add_group_card_and_exclude_from_stats` (`ALTER TABLE` 2줄 정제), 테스트 통과 |
| **S2** | 카드 API·`card-payments.ts`·`ledger-transactions.ts` 검증·직렬화·타입 구현 + 통합 테스트 | ✅ 완료 — 카드/거래 CRUD·잔액 무영향·예외 케이스 통합 테스트 통과 |
| **S3** | 지출 통계 제외 필터(`ledger-comparison`, `budgets`, `deficit-response`, `summary`, `dashboard/*`, `dashboard-insights`, `asset-report-builder`, `utils/ledger`) + `tax-card-tracker` 보조 지표 구현 + 단위·통합 테스트 | ✅ 완료 — 전체 테스트 99파일 1,029건·`tsc --noEmit`·`eslint src/ tests/` 통과 |
| **S4** | UI 반영 (카드 설정·카드 목록·거래 모달·거래 목록·연말정산 트래커 배지) | ✅ 완료 — UI 단위 테스트 4건 포함 관련 5파일 16건·`tsc --noEmit`·`eslint src/ tests/` 통과 |
| **S5** | **운영 DB 반영 (별도 승인 필수)**: `data/asset.db` 백업 → `migrate deploy` → 행 수/기존 컬럼 `false` 무결성 확인 | ✅ 완료 — 백업 `data/asset.group-card-backup-20270102.db` 생성, `migrate deploy` 적용, `cards` 11건(`group_true: 0`)·`ledger_transactions` 496건(`excluded_true: 0`)·FK 오류 0건 |
| **S6** | 문서 현행화 (`DATABASE.md`, `API_V1.md`, `DECISIONS.md`, 설계안 `archive/` 이동) 및 `npm run build`·`pm2 restart asset` (**별도 승인 필수**) | ✅ 완료 — 문서 현행화 및 아카이브 이동, `npm run build` 성공, `pm2 restart asset` `online`, 주요 API·페이지 `200 OK` |

**롤백 계획**:
- **코드 롤백**: `git revert` (추가형 컬럼·필드이므로 기존 호출과 충돌 없음).
- **DB 롤백**: 긴급 시 두 boolean 컬럼을 둔 채 코드만 되돌릴 수 있다. 완전 복원이 필요하면 S5 직전 백업본으로 복원한다(복원 전 현재 DB를 별도 재백업해 이후 입력 거래 유실에 대비).

---

## 9. 범위 밖 후속 확장 (미확정)

- **모임통장 잔액 추적 (B안)**: 추후 모임통장 잔액 자체도 보고 싶어지면 `Account.exclude_from_net_worth`를 도입해 순자산에서 분리하고 모임카드를 해당 계좌에 연결할 수 있다.
- **정기항목(`RecurringItem`) 모임카드 지원**: 모임통장 자동이체/정기결제까지 관리가 필요해지면 `RecurringItem.exclude_from_stats` 확장을 검토한다.
- **세무 시뮬레이션 분리 토글**: `/ledger/tax-card`에서 *"모임카드 제외하고 보수적으로 계산"* 체크박스를 추가해 타인 회비 공제 제외 시 환급액 차이를 비교하는 기능.
