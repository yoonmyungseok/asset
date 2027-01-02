# 데이터베이스

암호화폐 매매의 최신 거래를 수정·삭제할 때 직전 원가를 복원하기 위해 `investment_transactions`에 `crypto_cost_before`, `crypto_avg_before`를 저장한다. 기존 거래에는 이 값이 없으며 기존 자산은 자동 변환하지 않는다. 사용 전 Prisma 마이그레이션을 적용해야 한다.

## 연결

| 항목 | 값 |
|------|-----|
| Provider | SQLite |
| 기본 URL | `file:./data/asset.db` (`.env.example`) |
| 경로 해석 | `src/lib/database-path.ts` (`resolveDatabaseUrl()`) |
| Prisma 설정 | `prisma.config.ts` (Prisma 7, `dotenv/config` 로드 및 `migrations.seed` 정의) |
| 생성 클라이언트 | `src/generated/prisma` (`provider = "prisma-client"`, Git·ESLint 제외) |
| 드라이버 어댑터 | `@prisma/adapter-better-sqlite3` (`PrismaBetterSqlite3`, `timestampFormat: "unixepoch-ms"`) |
| CLI | `npm run db:*` → `scripts/run-prisma.ts`가 `DATABASE_URL` 정규화 후 Prisma CLI 호출 |
| Client | `src/lib/db.ts` (`createPrismaClient()` 팩토리 + 개발 환경 싱글톤, `prisma/seed.ts`·`scripts/migrate-db.ts` 공용) |

### CLI 실행 규칙

- **DB에 닿는 Prisma 명령은 `npx prisma`로 직접 실행하지 않는다.** 대신 `npm run db:*`(`db:migrate`, `db:push`, `db:seed`, `db:studio` 등)를 사용한다.
- `prisma.config.ts`와 `scripts/run-prisma.ts` 모두 `src/lib/database-path.ts`의 `resolveDatabaseUrl()`을 사용해 `DATABASE_URL`을 프로젝트 루트(cwd) 기준 절대경로로 정규화한다. 정본은 프로젝트 루트 기준 `data/asset.db`다.
- Prisma 7부터 `prisma migrate dev` / `reset` 시 자동 시드가 실행되지 않으므로, 시드가 필요할 때는 `npm run db:seed`를 명시 실행한다.
- 스크립트에서 직접 DB 클라이언트를 생성하거나 경로를 해석할 때도 자체 구현을 만들지 말고 `createPrismaClient()`와 `resolveDatabaseUrl()`을 사용한다.

## 스키마

파일: `prisma/schema.prisma`

### 자산 도메인

| Model | 용도 |
|-------|------|
| `AccountType` | 계좌 유형 마스터 |
| `Account` | 계좌·현금 잔액 |
| `AccountTargetAllocation` | 계좌별 목표 비중·허용 밴드 (M4-2, 계좌당 1행) |
| `SavingsGoal` | 모으기 목표 금액·목표월·포함 계좌 ID (단일 행) |
| `SavingsCoachReview` | 행동 대상 월·계좌 구성 버전·기준월 순이체·제안 근거 보관 |
| `Holding` | 보유 종목·예금 등 |
| `InvestmentTransaction` | 매수·매도·입출금 등 |
| `AccountYearlyLimit` | 연간 납입 한도 |
| `Category` | 가계부 카테고리 (트리) |
| `PaymentMethod` | 결제 수단 |
| `LedgerTransaction` | 가계부 거래 (self-FK `linked_transaction_id`로 정산 입금 연결, `exclude_from_stats`로 지출 통계 제외) |
| `Tag` | 거래 태그 |
| `LedgerTransactionTag` | 거래–태그 M:N |
| `Card` | 카드 (`is_group_card`로 모임통장 공동 체크카드 구분) |
| `CardBenefit` | 카드 혜택 |
| `CardSettlement` | 카드 월별 정산 기록 |
| `TaxCardRuleYear` | 연말정산 카드공제 연도 기준 (총급여·자녀 수·시작선·레거시 한도·구간별 추가한도, M2-1 확정값) |
| `TaxCardBaseLimit` | 총급여 구간·자녀 수별 기본 공제한도 (연도 기준 FK) |
| `TaxCardRate` | 공제 유형별 공제율 (연도 기준 FK) |
| `TaxDeductionMapping` | 원천→공제코드 매핑 (연도 기준 FK) |
| `Liability` | 부채 |
| `LiabilityInstallment` | 부채 할부 상환 일정 |
| `LiabilityTransaction` | 부채 거래 |
| `RecurringItem` | 반복 항목 |
| `Budget` | 월별 지출 예산 (최상위 지출 카테고리·연월 유니크, M3-1) |
| `DailySnapshot` | 일별 순자산 스냅샷 |
| `AccountSnapshot` | 계좌별 일 스냅샷 |
| `LiabilitySnapshot` | 부채별 일 스냅샷 |

금융기관 목록 API(`GET /api/v1/institutions`)는 Prisma 모델이 아니라 `src/lib/data/institutions.ts` 정적 데이터다.

### 건강 도메인 (`// Self Care` 섹션)

| Model | 용도 |
|-------|------|
| `UserSettings` | 프로필·영양 목표·Google Sheets (단일 행 패턴) |
| `WeightRecord` | 일별 체중 (`date` unique) |
| `RunningType` | 러닝 타입 마스터 |
| `RunningRecord` | 러닝 기록 |
| `RunningSplit` | 러닝 스플릿 |
| `Meal` | 일별 끼니 (`date` + `mealType` unique) |
| `FoodEntry` | 식단 항목 |
| `FoodItem` | 음식 DB |

자산·건강 FK는 **서로 연결하지 않는다** (동일 DB 파일만 공유).

## 마이그레이션

```bash
npm run db:migrate
```

| Migration | 설명 |
|-----------|------|
| `20260910110218_init` | 자산 스키마 초기 |
| `20260910142000_restore_unique_indexes` | 유니크 인덱스 복구 |
| `20260912000000_add_investment_transaction_tax` | `InvestmentTransaction.tax` |
| `20260912100000_add_holding_book_cost` | `Holding.book_cost` |
| `20260924100000_add_self_care_tables` | 건강(Self Care) 테이블 |
| `20261004120000_remove_budgets` | 레거시 예산 테이블 제거 |
| `20261108000000_crypto_sale_cost` | `InvestmentTransaction` 암호화폐 직전 원가 복원 컬럼 추가 |
| `20261212000000_add_card_benefits` | `CardBenefit` 테이블 |
| `20261213000000_add_liability_installments` | `LiabilityInstallment` 테이블 |
| `20261227000000_add_tax_card_tracker` | `TaxCardRuleYear`·`TaxCardRate`·`TaxDeductionMapping` 테이블 |
| `20261227120000_add_tax_card_base_limits` | `TaxCardRuleYear.child_count` 컬럼 및 `TaxCardBaseLimit` 테이블 |
| `20261227130000_add_tax_extra_limit_over_70m` | `TaxCardRuleYear.extra_limit_over_70m` 컬럼 (M2-1 확정: 7천만원 초과 구간 추가한도 100만원) |
| `20261228000000_add_budgets` | `Budget` 테이블 (M3-1: 최상위 지출 카테고리·월 단위 예산) |
| `20261227140000_add_account_target_allocations` | `AccountTargetAllocation` 테이블 (M4-2: 계좌별 목표 비중·허용 밴드) |
| `20270101120000_add_ledger_linked_transaction` | `LedgerTransaction.linked_transaction_id` 컬럼·self-FK(`ON DELETE SET NULL`)·인덱스 (더치페이 원거래 연결, S1) |
| `20270102100000_add_savings_goal` | `SavingsGoal` 테이블 추가 |
| `20270102110000_savings_coach_reviews` | 계좌 구성 버전과 월간 행동 기록 추가 |
| `20270102130000_add_savings_goal_purpose` | `SavingsGoal.purpose` 목표 목적 컬럼 추가 |
| `20270102142305_add_group_card_and_exclude_from_stats` | `Card.is_group_card`·`LedgerTransaction.exclude_from_stats` 컬럼 추가 (기본값 `false`, 모임통장 공동 체크카드 S1) |

개발 중 스키마만 맞출 때: `npm run db:push` (팀 정책에 따름).

## 시드

```bash
npm run db:seed
```

- 시드 명령은 `prisma.config.ts`의 `migrations.seed` (`tsx prisma/seed.ts`)에 정의되어 있으며, Prisma 7에서는 마이그레이션 후 자동 실행되지 않으므로 필요 시 직접 실행한다.
- 자산: `prisma/seed.ts` — 계좌 유형, 카테고리, 결제 수단, 카드공제 기준표 등 (`createPrismaClient()` 사용)
- 건강: `src/lib/care/seed.ts` (`runCareSeed()`)

## 레거시 이관

| 스크립트 | 용도 |
|----------|------|
| `npm run db:import` | 이전 `asset.db` → Prisma DB |
| `npm run db:migrate-care` | self-care `dev.db` → 통합 DB |

## 로컬 파일

`data/*.db`는 일반적으로 git에 포함하지 않는다.
