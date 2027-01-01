# 더치페이 원거래 연결(`linked_transaction_id`) 설계안

- 대상: 가계부 정산(`reimbursement_in` · `reimbursement_out`)과 실소비·카테고리·예산 집계 개선
- 기준: [API_V1.md](API_V1.md), [DATABASE.md](DATABASE.md), M3-2(실소비 vs 카드사용액 분리) 반영 상태
- 상태: **S1~S6 구현·운영 DB 마이그레이션·배포 완료**

> [!NOTE]
> S1(Prisma 스키마 + 마이그레이션 SQL), S2(순수 집계·`indexLinkedSettlements`·`budgets`/`deficit-response` `basis`), S3(거래 CRUD 검증·삭제 방어·`summary`/`budgets` API 연동), S4(UI 배지·`[정산 받기]`·원거래 연결 드롭다운·토글), S5(운영 DB 백업·`migrate deploy`·무결성 확인), S6(문서 현행화·`npm run build`·`pm2 restart asset`·응답 확인)를 모두 완료했다.

---

## 1. 배경 및 현황

현재 프로젝트는 더치페이·대납 정산을 위해 `LedgerTransaction.type`에 `reimbursement_out`(반환예정)과 `reimbursement_in`(반환입금)을 이미 지원한다.
예시("20,000원 결제 후 10,000원 정산받음")는 현재 아래 두 건으로 기록한다.

1. `expense` 20,000원 (식비, 원래 결제수단·카드 유지 → 계좌 잔액/카드 부채 `-20,000원`, 연말정산 대상 `20,000원`)
2. `reimbursement_in` 10,000원 (입금 계좌 선택 → 계좌 잔액 `+10,000원`, 수입 집계 제외)

그러나 `ledger_transactions`에 **원거래 연결 FK가 없어**([schema.prisma](../prisma/schema.prisma)) 다음 한계가 있다.

| 구분 | 현행 동작 및 근거 | 문제점 |
|---|---|---|
| **혼합 상계 버그** | `computeNetExpenseBreakdown`([ledger-comparison.ts](../src/lib/services/ledger-comparison.ts)): `net_expense = max(0, gross_expense - max(0, reimbursement_in - reimbursement_out))` | 현금 왕복 대납(`reimbursement_out` 50,000원, 미회수)과 식비 더치페이(`reimbursement_in` 10,000원)가 같은 달에 있으면 `max(0, 10,000 - 50,000) = 0`이 되어 **더치페이 10,000원 차감이 소실**된다. |
| **월 경계 왜곡** | `aggregateMonthExpenseBreakdown`이 입금월 기준으로만 합산 | 12월 31일 `20,000원` 결제 → 1월 2일 `10,000원` 입금 시, 12월 실소비는 `20,000원` 그대로이고 1월 다른 지출에서 `10,000원`이 빠진다. 초과분은 `unapplied_reimbursement_excess`로 분리된다. |
| **카테고리·예산 괴리** | `summary`의 `by_category`, `budgets.ts`의 `spent`, `deficit-response.ts`의 `budgetOverruns`·`topIncreases` 모두 `type = "expense"` 결제 총액만 집계 | 식비에서 10,000원을 돌려받아도 카테고리 차트·예산 사용률에는 `20,000원` 그대로 잡힌다. |
| **응답 필드 기준 혼재** | `summary/route.ts`에서 `net_cashflow = incomeTotal.minus(expenseTotal)` (총지출 기준), `surplus_allocation`·`deficit_response.is_deficit`는 `net_expense` 기준 | 분석 화면의 순현금흐름과 잉여금·적자 판정 기준이 서로 다르다. |
| **일별 합계/행 표시** | `aggregateDailyTotals`([ledger.ts](../src/lib/utils/ledger.ts))에서 `reimbursement_in` 제외 | 원거래 행에서 정산 여부나 실부담액을 바로 알 수 없다. |

---

## 2. 확정 설계 원칙

| 항목 | 결정 | 이유 |
|---|---|---|
| **연결 방식** | `LedgerTransaction`에 nullable self-FK `linked_transaction_id Int?` 추가 (`onDelete: SetNull`, **1:N 허용**) | 단일 카드 승인 원거래(`20,000원`)를 쪼개지 않으므로 계좌 잔액·카드 부채·홈택스 대사·연말정산과 100% 일치. 여러 명에게 나눠 받는 분할 정산도 자연스럽게 지원 |
| **자동 분할(Split) 배제** | 입력 시 `expense 10,000` + `reimbursement_out 10,000`으로 쪼개지 않음 | 카드 결제 1건이 2행으로 갈라져 카드 대금·홈택스 대사·수정/삭제 롤백이 크게 복잡해짐 |
| **월 귀속 기준** | **원거래 귀속월 기준 (발생주의)** | 12월 31일 `20,000원` 결제에 1월 2일 `10,000원` 정산이 연결되면 **12월 실소비 `10,000원`**으로 반영. 실제 입금 계좌 잔액 변동은 입금일(1월 2일)에 그대로 유지하되 1월 실소비 차감에는 반영하지 않음 |
| **카테고리·예산 기준** | **결제 총액(`gross`) / 실소비(`net`) 토글** | API 기본값은 하위 호환을 위해 `gross`로 유지하고, `basis=net` 파라미터 및 UI 토글로 카테고리 차트·월 예산·적자 대응에서 실소비를 전환 조회 |
| **기존 데이터 fallback** | `linked_transaction_id IS NULL`인 기존 정산 거래는 현행 `max(0, unlinked_in - unlinked_out)` 유지 | 기존 DB 데이터를 강제로 추측 매칭하지 않으면서 과거 월 집계와 하위 호환 보장 |
| **수입 제외** | `reimbursement_in`은 `total_income`에서 계속 제외 | 정산 입금은 내 소비의 회수이지 소득이 아님 |
| **연말정산 카드 공제** | 현행과 동일하게 `type = "expense"` 결제 총액 기준 유지 | [API_V1.md](API_V1.md)의 M3-2 정책 계승. 실제 세법상 더치페이 공제 인정 여부는 본 설계 범위에서 단정하지 않으며 기존 정책(`expense` 총액)을 그대로 따른다 |

---

## 3. 데이터 모델 및 마이그레이션

### 3.1 Prisma 스키마 변경안

파일: `prisma/schema.prisma` (`LedgerTransaction`)

```prisma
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
  created_at            DateTime @default(now())

  category           Category               @relation(fields: [category_id], references: [id])
  payment_method     PaymentMethod?         @relation(fields: [payment_method_id], references: [id])
  account            Account?               @relation("LedgerAccount", fields: [account_id], references: [id])
  to_account         Account?               @relation("LedgerToAccount", fields: [to_account_id], references: [id])
  card               Card?                  @relation(fields: [card_id], references: [id])
  linked_transaction LedgerTransaction?     @relation("LedgerSettlement", fields: [linked_transaction_id], references: [id], onDelete: SetNull)
  settlements        LedgerTransaction[]    @relation("LedgerSettlement")
  tags               LedgerTransactionTag[]

  @@index([linked_transaction_id])
  @@map("ledger_transactions")
}
```

### 3.2 SQLite 마이그레이션 주의사항

- **실행 도구**: 반드시 `npm run db:migrate` 사용 (`npx prisma` 직접 실행 금지 — [DATABASE.md](DATABASE.md) 규칙).
- **SQLite 외래키 변경 동작**: SQLite에서 기존 테이블에 외래키 제약(`REFERENCES ledger_transactions(id) ON DELETE SET NULL`)을 추가할 때 Prisma migrate는 테이블 재생성(`CREATE TABLE new_...` → 데이터 복사 → `DROP TABLE` → `RENAME`) SQL을 생성할 수 있다.
- 생성된 마이그레이션 SQL을 적용 전에 반드시 검토해 기존 컬럼·인덱스·데이터(`ledger_transaction_tags` 포함) 손실이 없는지 테스트 DB에서 선행 검증한다.
- **`onDelete: SetNull` 이중 방어**: SQLite 연결 설정에 따라 외래키 cascade가 지연되거나 비활성인 경우를 대비해, `deleteLedgerTransaction` 서비스 트랜잭션 내에서도 삭제 전 `updateMany({ where: { linked_transaction_id: transactionId }, data: { linked_transaction_id: null } })`를 명시적으로 수행한다.
- **기존 행 호환**: 기존 모든 거래의 `linked_transaction_id`는 `NULL`로 채워지며, 데이터 백필은 수행하지 않는다.

---

## 4. 집계 및 계산 규칙

모든 금액 계산은 `decimal.js`(`Decimal`)를 사용하며 API 응답은 문자열 직렬화한다.

### 4.1 정산 거래의 3가지 분류

당월 기준으로 `reimbursement_in`과 `reimbursement_out`은 아래 3개 그룹으로 엄격히 분리한다. **어느 거래도 두 그룹에 중복 포함되지 않는다.**

| 그룹 | 조건 | 처리 방식 |
|---|---|---|
| **G1. 지출 정산 (연결)** | `type = "reimbursement_in"` AND `linked_transaction_id IS NOT NULL` AND 원거래 `type = "expense"` | 원거래의 **귀속월**과 **카테고리**에 직접 차감 |
| **G2. 대납 회수 (연결)** | `type = "reimbursement_in"` AND `linked_transaction_id IS NOT NULL` AND 원거래 `type = "reimbursement_out"` | **왕복 대납 회수**로만 기록. **실소비 차감에서 완전 제외** |
| **G3. 미연결 (fallback)** | `type IN ("reimbursement_in", "reimbursement_out")` AND `linked_transaction_id IS NULL` | 입금월 기준 현행 수식 `max(0, unlinked_in - unlinked_out)`으로만 계산 |

> 참고: G2의 원거래(`reimbursement_out`)가 `linked_transaction_id = NULL`인 경우, 기존 G3의 `unlinked_out`과 이중으로 상계하지 않도록 **주의**해야 한다.
> - **규칙**: G2 정산이 1건 이상 연결된 `reimbursement_out` 거래는 더 이상 미연결 대납이 아니므로 G3의 `unlinked_out` 집계에서 **제외**한다(부분 회수 시에도 잔여 미회수액은 원거래 기준 대납 상태로 남으며, 실소비 차감 대상이 아니므로 G3 `unlinked_in`을 깎지 않아야 한다).
> - 즉, G3 `unlinked_out`은 "`linked_transaction_id IS NULL`이면서 연결된 `settlements`가 없는 `reimbursement_out`"만 포함한다.

### 4.2 월 실소비 (`net_expense`) 공식

대상 연·월 $M$에 대하여:

1. **결제 총액**:
   $$G_M = \sum_{tx \in M,\, tx.type = \text{expense}} tx.amount$$
2. **원거래 귀속 연결 정산 차감액 (G1)**:
   - 원거래 $tx$가 월 $M$에 속하고 $tx.type = \text{expense}$일 때:
     - $S(tx) = \sum_{s \in tx.settlements,\, s.type = \text{reimbursement\_in}} s.amount$ (정산 입금일 `s.transaction_date`의 월과 무관!)
     - 원거래별 적용 차감액: $C(tx) = \min(tx.amount,\, S(tx))$
     - 원거래별 실부담액: $N(tx) = \max(0,\, tx.amount - S(tx))$
   - 월 전체 연결 정산 차감액:
     $$L_M = \sum_{tx \in M,\, tx.type = \text{expense}} C(tx)$$
   - 연결 정산 초과분(정상 검증 통과 시 0원):
     $$E^{\text{linked}}_M = \sum_{tx \in M,\, tx.type = \text{expense}} \max(0,\, S(tx) - tx.amount)$$
3. **미연결 정산 차감액 (G3 fallback)**:
   - $U^{\text{in}}_M$: 입금일이 월 $M$이고 `linked_transaction_id IS NULL`인 `reimbursement_in` 합계
   - $U^{\text{out}}_M$: 출금일이 월 $M$이고 연결된 `settlements`가 없는 `reimbursement_out` 합계
   - $U_M = \max(0,\, U^{\text{in}}_M - U^{\text{out}}_M)$
4. **최종 월 실소비**:
   - 연결 차감을 먼저 적용한 잔여 지출: $G^{\text{after\_linked}}_M = \max(0,\, G_M - L_M)$
   - 최종 실소비:
     $$N_M = \max(0,\, G^{\text{after\_linked}}_M - U_M)$$
   - 미적용 미연결 초과분:
     $$E^{\text{unlinked}}_M = \max(0,\, U_M - G^{\text{after\_linked}}_M)$$
   - 기존 호환 필드 `unapplied_reimbursement_excess`에는 $E^{\text{linked}}_M + E^{\text{unlinked}}_M$을 반환한다.

> [!IMPORTANT]
> 기존 데이터가 모두 `linked_transaction_id IS NULL`일 때 $L_M = 0$, $G^{\text{after\_linked}}_M = G_M$, $U_M = \max(0, \text{in} - \text{out})$이므로 현행 `computeNetExpenseBreakdown` 결과와 **정확히 100% 동일**하다.

### 4.3 대표 시나리오 검증 예시

| 시나리오 | 거래 내역 | 결제 총액 | 연결 차감 ($L$) | 미연결 차감 ($U$) | 최종 실소비 ($N$) |
|---|---|---|---|---|---|
| **일반 더치페이 (동월)** | 1월 `expense` 식비 20,000 + 1월 `reimbursement_in` 10,000 (연결) | 1월: 20,000 | 10,000 | 0 | **1월: 10,000** (식비 10,000) |
| **월 경계 더치페이** | 12월 31일 `expense` 식비 20,000 + 1월 2일 `reimbursement_in` 10,000 (연결) | 12월: 20,000 / 1월: 0 | 12월: 10,000 / 1월: 0 | 0 | **12월: 10,000 / 1월: 0** (입금 계좌 잔액만 1월 +10,000) |
| **혼합 상계 버그 해소** | 1월 `reimbursement_out` 50,000 (미회수) + 1월 `expense` 식비 20,000 + 1월 `reimbursement_in` 10,000 (식비 연결) | 1월: 20,000 | 10,000 | `max(0, 0 - 50,000) = 0` | **1월: 10,000** (기존 버그였던 20,000원 유지 문제 해소) |
| **대납 후 회수 (연결)** | 1월 `reimbursement_out` 50,000 + 1월 `reimbursement_in` 50,000 (대납 연결, G2) + 1월 `expense` 식비 20,000 | 1월: 20,000 | 0 | 0 (G2 분리, 원거래도 G3 제외) | **1월: 20,000** |
| **분할 정산 (1:N)** | 1월 `expense` 식비 30,000 + 1월 `reimbursement_in` 10,000 (연결) + 2월 `reimbursement_in` 10,000 (연결) | 1월: 30,000 / 2월: 0 | 1월: 20,000 / 2월: 0 | 0 | **1월: 10,000 / 2월: 0** |
| **기존 미연결 데이터** | 1월 `expense` 20,000 + 1월 `reimbursement_in` 10,000 (미연결) | 1월: 20,000 | 0 | 10,000 | **1월: 10,000** (fallback 유지) |

### 4.4 카테고리별 실소비 · 월 예산 · 적자 대응 (`gross` / `net` 토글)

1. **카테고리별 실소비 (`by_category_net` 또는 `basis=net`)**:
   - 최상위 카테고리 $k$ 및 그 자손 카테고리에 속하는 월 $M$의 각 `expense` 거래에 대해:
     $$\text{net\_amount}(k) = \sum_{tx \in M,\, cat(tx) \in k} N(tx)$$
   - `ratio`: 카테고리 합계 분모를 `net_expense`(또는 `sum(net_amount(k))` — 미연결 정산액이 있는 경우 구분 명시) 기준으로 계산한다.
     - 미연결 정산액($U_M > 0$)은 특정 카테고리에 임의 배분하지 않고 **`unallocated_reimbursement_offset`** 필드로 분리한다.
     - 따라서 `sum(by_category_net.amount) - unallocated_reimbursement_offset` (하한 0원) = `net_expense`가 성립한다.
     - 비율(`ratio`)은 `sum(by_category_net.amount)` 기준 비중으로 계산해 도넛 차트 합계가 100%가 되게 한다.
2. **월 예산 (`budgets.ts`)**:
   - `GET /api/v1/budgets?year=&month=&basis=gross|net` (기본값 `gross` — 기존 호출·테스트 호환).
   - `basis=gross`: 현행 결제 총액(`expense` 합계).
   - `basis=net`: 원거래 귀속월 기준 카테고리별 연결 정산 차감 후 실소비 합계($\sum N(tx)$).
     - 미연결 정산액($U_M$)은 카테고리를 알 수 없으므로 예산 행에서 임의 차감하지 않고, 응답 최상위에 `unallocated_reimbursement_offset` 및 안내 문구로 노출한다.
3. **적자 대응 (`deficit-response.ts`)**:
   - `is_deficit`·`deficit`: 이미 실소비(`net_expense`) 기준.
   - `budget_overruns`·`top_increases`: `basis=net` 조회 시 실소비 기준 카테고리 합계를 사용(3개월 평균 역시 같은 `basis`로 계산해 비교 기준을 일치시킨다).
   - `fixed_expense` / `variable_expense`: `basis=net`이면 각 `expense` 거래의 $N(tx)$를 `is_fixed` 여부로 합산.
4. **연말정산 카드 트래커 (`tax-card-tracker.ts`)**:
   - `basis`와 무관하게 **항상 `type = "expense"` 결제 총액**을 사용한다.
5. **분석 API `net_cashflow`**:
   - 기존 호환을 위해 `net_cashflow`는 유지하되 의미를 문서화하거나, 실소비 기준 순현금흐름(`net_expense_cashflow = total_income - net_expense`)을 함께 반환해 `surplus_allocation.surplus`와의 괴리를 없앤다.
6. **잉여금 배분 (`surplus-allocation.ts`)**:
   - 이미 `net_expense`를 입력으로 받으므로 `net_expense`가 개선되면 자동으로 정확해진다. 단, 비상금 목표 산정용 `avg_monthly_expense`는 결제 총액(`sumExpensesForRecentMonths`) 기준인지 실소비 기준인지 추후 일관성 검토 대상으로 남긴다(본 설계에서는 현행 유지).

---

## 5. 검증·예외 조건 및 경계 케이스

### 5.1 생성/수정 검증 규칙 (`ledger-transactions.ts`)

| 상황 | 처리 (HTTP 상태) | 설명 |
|---|---|---|
| `reimbursement_in`의 `linked_transaction_id`가 존재하지 않음 | `404` | "연결할 원거래를 찾을 수 없습니다." |
| `reimbursement_in`의 연결 대상이 `expense`·`reimbursement_out` 이외(`income`, `transfer`, `card_bill_payment`, `reimbursement_in`) | `400` | "정산 입금은 지출 또는 반환예정 거래에만 연결할 수 있습니다." |
| `linked_transaction_id === id` (자기 참조) | `400` | "자기 자신을 원거래로 연결할 수 없습니다." |
| `reimbursement_in` 이외 유형(`expense`, `income`, `transfer`, `card_bill_payment`, `reimbursement_out`)에 `linked_transaction_id` 지정 | `400` | "반환 입금 거래만 원거래에 연결할 수 있습니다." (`reimbursement_out` 연결은 본 설계 범위 밖) |
| 누적 정산액 > 원거래 금액 (신규 등록 또는 정산 금액 수정 시) | `400` | "연결된 정산 합계가 원거래 금액을 초과할 수 없습니다." (현재 연결 합계·잔여 가능 금액을 오류 메시지에 포함) |
| 원거래 금액을 누적 정산액보다 작게 수정 | `400` | "이미 연결된 정산 합계(X원)보다 원거래 금액을 작게 수정할 수 없습니다." |
| 이미 `settlements`가 연결된 원거래의 `type`을 변경 (`expense` → `transfer`, `reimbursement_out` → `expense` 등) | `409` | "정산 입금이 연결된 거래는 유형을 변경할 수 없습니다. 연결을 해제한 뒤 변경해 주세요." |
| 정산 거래(`reimbursement_in`)의 `linked_transaction_id`를 `null`로 해제하거나 다른 유효 원거래로 재연결 | 허용 (`200`) | 변경 전 원거래는 자동 복원, 변경 후 원거래에 대해 초과 정산 재검증 수행 |
| 정산 금액/날짜가 `0` 이하이거나 비정상 숫자 | `400` / `422` | 기존 `decimalSchema` 양수 검증 규칙 계승 |

### 5.2 삭제 및 참조 무결성

- **원거래(`expense` / `reimbursement_out`) 삭제 시**:
  - `tx.ledgerTransaction.updateMany`로 연결 정산의 `linked_transaction_id`를 `null`로 전환 후 원거래 삭제 (DB `onDelete: SetNull`과 이중 보장).
  - 정산 입금(`reimbursement_in`) 거래와 입금 계좌 잔액 변동은 **삭제하지 않고 보존**된다.
  - 미연결 상태로 전환된 정산 거래는 이후 G3 fallback 규칙을 탄다.
  - UI 삭제 확인 모달에 *"이 거래에 연결된 정산 N건(합계 X원)이 미연결 상태로 전환됩니다."* 경고를 표시한다.
- **정산 거래(`reimbursement_in`) 삭제 시**:
  - 기존 `reverseLedgerBalanceEffects`로 입금 계좌 잔액을 되돌리고 행을 삭제.
  - 원거래의 `settled_amount`·`net_amount`는 조회 시점 집계이므로 자동 복원된다.

### 5.3 월 경계·동시성·정합성

- **과거 월 재계산**: 12월 결제(`20,000원`)에 1월 입금(`10,000원`)을 나중에 연결·수정·삭제하면, 12월의 `net_expense`·`by_category_net`·`budgets(basis=net)`·`surplus_allocation`·`deficit_response`가 즉시 갱신된다. (캐시 테이블 없이 조회 시점 집계)
- **정산일 < 원거래일 허용 여부**: 카드 승인 반영 지연 등으로 입금일이 결제일보다 1~2일 빠른 경우가 드물게 있을 수 있으므로 날짜 선후는 차단하지 않는다.
- **동시성**: 초과 정산 검증과 `create`/`update`는 반드시 기존과 동일하게 `prisma.$transaction` 내부에서 실행한다.
- **무영향 보장 항목**:
  - 계좌 잔액·카드 부채(`applyLedgerBalanceEffects` / `reverseLedgerBalanceEffects`)
  - 카드대금 납부(`card_bill_payment`)
  - 홈택스 간소화 자료 대사(`POST /api/v1/tax/reconcile`)
  - 연말정산 카드 공제(`GET /api/v1/tax/card-tracker`)
  - 건강 도메인(`/api/*`, `src/lib/care/*`)

---

## 6. API · 타입 · UI 변경 범위

### 6.1 API 변경안

| 엔드포인트 | 변경 내용 | 하위 호환 |
|---|---|---|
| `GET /api/v1/ledger-transactions` | 각 항목에 `linked_transaction_id`, `linked_transaction_summary`(원거래 날짜·유형·금액·적요/카테고리 요약), `settled_amount`(연결된 정산 합계, `expense`/`reimbursement_out`만 의미 있음), `settlement_count`, `net_amount`(`max(0, amount - settled_amount)`) 추가 | 필드 추가만 (호환) |
| `POST /api/v1/ledger-transactions` | `linked_transaction_id?: number \| null` 허용, §5.1 검증 수행 | 선택 필드 (호환) |
| `PATCH /api/v1/ledger-transactions/[transactionId]` | `linked_transaction_id?: number \| null` 허용(변경·해제), §5.1 검증 수행 | 선택 필드 (호환) |
| `DELETE /api/v1/ledger-transactions/[transactionId]` | 연결 정산 존재 시 `linked_transaction_id` 해제 후 삭제 (선택: 응답에 `unlinked_settlement_count` 포함) | 호환 |
| `GET /api/v1/ledger-transactions/summary` | 쿼리 `basis=gross\|net` 추가(기본 `gross`). 응답에 `linked_reimbursement_in_total`(G1), `linked_out_repaid_total`(G2), `unlinked_reimbursement_offset`(G3), `net_expense`, `net_expense_cashflow`, `by_category_net` 추가. `basis=net`일 때 `deficit_response`도 실소비 기준으로 계산 | 기존 필드·기본값 유지 (호환) |
| `GET /api/v1/budgets` | 쿼리 `basis=gross\|net` 추가(기본 `gross`). 응답에 `basis`, `unallocated_reimbursement_offset` 추가 | 기존 기본값 유지 (호환) |

> 참고: `linked_transaction_id`로 원거래의 `settlements`를 집계할 때는 N+1 쿼리를 피하기 위해 `LEDGER_TX_INCLUDE`에 `settlements: { select: { id: true, amount: true, transaction_date: true, type: true } }` 및 `linked_transaction: { select: { id: true, transaction_date: true, type: true, amount: true, merchant: true, memo: true, category: { select: { name: true, parent: { select: { name: true } } } } } }`를 포함한다.

### 6.2 UI/UX 변경안

1. **거래 목록** (`src/app/ledger/page.tsx`, `src/components/ledger/LedgerTransactionGroup.tsx`):
   - `expense` / `reimbursement_out` 행에 연결된 정산이 있으면 배지 표시:
     - 예: `정산 10,000원 · 실부담 10,000원` (완납 회수 시 `회수 완료`)
   - 행 액션에 **`[정산 받기]`** 버튼 추가(잔여 금액이 0보다 큰 `expense` / `reimbursement_out`에만 노출).
     - 클릭 시 거래 입력 모달을 `type = "reimbursement_in"`, `linked_transaction_id = tx.id`, 기본 금액 제안(예: `expense`는 잔여 금액의 절반 또는 수기 입력, `reimbursement_out`은 미회수 잔액 전액) 상태로 오픈.
   - `reimbursement_in` 행에 `linked_transaction_summary`가 있으면 *"연결: 12/31 식비 20,000원"* 보조 텍스트 표시.
   - 원거래 삭제 확인 모달에 미연결 전환 안내 표시.
2. **거래 입력/수정 모달** (`src/components/ledger/TransactionFormModal.tsx`):
   - `반환 입금`(`reimbursement_in`) 선택 시 **"원거래 연결 (선택)"** 검색/드롭다운 추가 (최근 `expense`·`reimbursement_out` 중 잔여 가능액 > 0인 항목 우선 노출, 이미 연결된 원거래 포함).
   - 원거래 선택 시 잔여 정산 가능 금액을 힌트로 표시하고, 초과 입력 시 즉시 인라인 안내.
3. **가계부 분석** (`src/app/ledger/analysis/page.tsx`, `src/components/ledger/CategorySpendingBreakdown.tsx`):
   - 상단 또는 카테고리 카드 헤더에 **`[결제 총액 | 실소비]` 토글** 배치.
   - `실소비` 선택 시 카테고리별 지출 차트·비율·적자 대응 근거가 `basis=net` 기준으로 전환.
   - 미연결 정산 차감액(`unallocated_reimbursement_offset`)이 0보다 크면 *"카테고리 미연결 정산 -X원은 합계에만 반영됨"* 안내 문구 표시.
   - 기존 "정산 차감 후 실소비" 카드에는 연결 지출 정산(G1) / 대납 회수 제외(G2) / 미연결 fallback(G3) 내역을 구분해 보여 준다.
4. **월 예산** (`src/app/ledger/budgets/page.tsx`):
   - 상단에 **`[결제 총액 | 실소비]` 토글** 추가 (`GET /api/v1/budgets?year=&month=&basis=`).
   - 기본값은 `결제 총액`(또는 사용자 선호 저장 없이 페이지 상태 `gross` 시작, 추후 결정 가능).
   - `실소비` 선택 시 사용률·초과액·배지 모두 실소비 기준으로 갱신하고, 미연결 정산액이 있으면 상단에 안내 배너 표시.

### 6.3 예상 영향 파일 목록

| 레이어 | 파일 |
|---|---|
| 스키마 | `prisma/schema.prisma`, `prisma/migrations/<timestamp>_add_ledger_linked_transaction/migration.sql` |
| 검증·직렬화·타입 | `src/lib/validations/ledger.ts`, `src/lib/api/serializers.ts`, `src/types/api.ts` |
| 서비스 | `src/lib/services/ledger-transactions.ts`, `src/lib/services/ledger-comparison.ts`, `src/lib/services/budgets.ts`, `src/lib/services/deficit-response.ts` |
| API 라우트 | `src/app/api/v1/ledger-transactions/route.ts`, `src/app/api/v1/ledger-transactions/[transactionId]/route.ts`, `src/app/api/v1/ledger-transactions/summary/route.ts`, `src/app/api/v1/budgets/route.ts` |
| UI | `src/components/ledger/TransactionFormModal.tsx`, `src/components/ledger/LedgerTransactionGroup.tsx`, `src/components/ledger/CategorySpendingBreakdown.tsx`, `src/app/ledger/page.tsx`, `src/app/ledger/analysis/page.tsx`, `src/app/ledger/budgets/page.tsx` |
| 문서 | `docs/DATABASE.md`, `docs/API_V1.md`, `docs/DECISIONS.md` (구현 시 현행화) |

---

## 7. 테스트 계획

| 구분 | 테스트 항목 |
|---|---|
| **단위 (`net-expense` 확장)** | 동월 연결 정산(G1), 월 경계 연결 정산(12월 결제 → 1월 입금), 혼합 상계 버그 해소(`reimbursement_out` 50,000 + 식비 연결 `reimbursement_in` 10,000 → 실소비 차감 10,000 유지), 대납 회수 연결(G2) 실소비 미차감 및 원거래 G3 제외, 분할 정산(1:N), 기존 미연결 fallback(G3) 완전 호환, G1+G3 동시 존재 및 하한 0원 |
| **단위 (`budgets` / `deficit-response`)** | `basis=gross` vs `basis=net` 전환, 연결 정산이 있는 카테고리의 예산 초과 해소, 미연결 정산액이 카테고리 예산에서 임의 차감되지 않고 `unallocated_reimbursement_offset`에 남음, `basis=net`에서 직전 3개월 평균 동일 기준 비교 |
| **통합 (거래 CRUD + 검증)** | 유효 연결 생성(`expense`, `reimbursement_out`), 미존재 원거래 `404`, 허용 불가 유형(`income`, `transfer`, `card_bill_payment`, `reimbursement_in`) `400`, 자기 참조 `400`, 누적 초과 정산 `400`, 원거래 금액 축소 시 초과 `400`, 정산 연결된 원거래 유형 변경 `409`, 정산 연결 해제(`null`) 및 재연결, 원거래 삭제 시 정산 `linked_transaction_id = null` 보존 + 잔액 무변동 |
| **통합 (무영향 회귀)** | 연말정산 `GET /api/v1/tax/card-tracker`가 연결 정산 이후에도 결제 총액 유지, 카드 부채·입출금 계좌 잔액 변동 없음, 기존 `ledger-*`·`budget-*`·`net-expense`·`tax-card-*` 테스트 전체 통과 |
| **UI 검증** | `[정산 받기]` 프리필 흐름, 거래 모달 원거래 드롭다운·초과 경고, `/ledger/analysis`·`/ledger/budgets`의 `결제 총액 / 실소비` 토글 동작, 원거래 삭제 경고 문구 |

---

## 8. 단계별 구현 및 배포·롤백 절차

| 단계 | 작업 | 상태 | 완료 기준 |
|---|---|---|---|
| **S1** | `prisma/schema.prisma` 수정 및 마이그레이션 SQL 생성 (격리 테스트 DB에서만 적용, 운영 DB 미적용) | ✅ 완료 | 테스트 DB 마이그레이션 및 생성 SQL 검토 통과 (`20270101120000_add_ledger_linked_transaction`) |
| **S2** | `ledger-comparison.ts`·`budgets.ts`·`deficit-response.ts` 순수 계산·`indexLinkedSettlements` 분리 및 단위 테스트 | ✅ 완료 | 단위 테스트 통과 (`linked-net-expense`, `budgets-basis`, `deficit-response-basis`) |
| **S3** | `ledger-transactions.ts` 검증·삭제 방어 + API 라우트·직렬화·타입 + 통합 테스트 | ✅ 완료 | 통합 테스트 통과 (`linked-settlement`), `tsc --noEmit`·`eslint` 통과 |
| **S4** | UI (`[정산 받기]`, 원거래 연결 드롭다운, `결제 총액 / 실소비` 토글, 삭제 경고) | ✅ 완료 | 타입·린트·관련 테스트 통과 (운영 DB 반영 후 브라우저 수동 확인 대기) |
| **S5** | **운영 DB 반영 (별도 승인 필수)**: `data/asset.db` 백업 → `migrate deploy` → 행 수/무결성 확인 | ✅ 완료 | 백업 `data/asset.dutch-pay-backup-20270101.db` 생성, `20261227140000_add_account_target_allocations` 이력 resolve 후 `20270101120000_add_ledger_linked_transaction` 적용, `ledger_transactions` 492건 일치·전량 `NULL`·FK 오류 0건 |
| **S6** | 문서 현행화 (`DATABASE.md`, `API_V1.md`, `DECISIONS.md`) 및 빌드·재기동 (`npm run build && pm2 restart asset` — 별도 승인) | ✅ 완료 | 문서 동기화, `npm run build` 성공, `pm2 restart asset` `online`, 주요 API·페이지 `200 OK` |

**롤백 계획**:
- 코드 롤백: `git revert` (API 신규 파라미터/필드는 추가형이므로 기존 호출과 충돌하지 않음).
- DB 롤백: 추가형 nullable 컬럼이므로 긴급 시 컬럼을 둔 채 코드만 되돌릴 수 있다. 완전 복원이 필요하면 S5 직전 백업본으로 복원한다(단, 복원 시 이후 입력된 거래가 유실되므로 복원 전 현재 DB를 별도 재백업한다).

---

## 9. 범위 밖 후속 확장 (미확정)

- **미정산 예정액(미수금) 추적**: 원거래에 "내 몫" 또는 "받을 예정 금액"을 저장해 아직 정산받지 못한 금액 목록을 관리하는 기능.
- **대시보드 현금흐름 추이(`cashflow-trend`) 실소비 토글**: 현재는 가계부 분석·월 예산 화면만 토글 대상으로 포함.
- **로컬 LLM 서술(`POST /api/v1/ledger-narration`) 연동**: 연결 정산 기반 실소비·G1/G2 구분 요약을 문장 변환 입력에 포함할지 여부.
- **`reimbursement_out` 간 연결**: 선송금에 대한 분할 대납 연결 등 복잡한 다단계 정산은 본 설계에서 제외한다.
