# 데이터 흐름

## 공통

- 날짜 키: 자산 가계부는 ISO datetime/날짜 필드 혼용(기존 스키마), 건강은 **`yyyy-MM-dd` 문자열** (`src/lib/care/utils.ts`).
- Prisma 클라이언트: `src/lib/db.ts` 단일 인스턴스.

---

## 통합 홈 `/`

```
page.tsx
  → GET /api/v1/dashboard/overview     (api client)
  → CareDashboardSection → GET /api/dashboard
```

---

## 자산 대시보드

```
GET /api/v1/dashboard/overview
  → dashboard-overview 서비스
  → 계좌·부채·순자산 집계

POST /api/v1/dashboard/refresh
  → 시세·스냅샷 갱신 트리거

GET /api/v1/dashboard/net-worth-trend?…
GET /api/v1/dashboard/cashflow-trend?…
GET /api/v1/dashboard/account-performance?…
```

`AppLayout`은 overview의 `net_worth`를 헤더에 표시한다.

대시보드 페이지는 overview 조회 중 제목과 카드 자리에 자리표시자를 표시한다. 순자산 추이, 현금흐름 추이, 투자 성과, 부채 내역은 각각 조회하고, 실패하면 해당 카드에서 재시도한다.

## 가계부

```
GET/POST /api/v1/ledger-transactions
PATCH/DELETE /api/v1/ledger-transactions/[transactionId]
GET /api/v1/ledger-transactions/summary
```

생성·수정 시 `bank-transfers`, `card-payments` 등이 잔액·카드 부채와 연동된다. 신용카드 사용은 사용일에 지출로 집계되어 카드 부채를 늘린다. 카드대금 납부는 출금일에 가계부 거래로 남기고 결제 계좌 잔액과 카드 부채를 같은 금액만큼 줄인다. 지출 집계에서는 납부를 제외한다.

거래 입력 화면에는 고정지출 선택 항목이 없으며 새 거래는 수동으로 입력한다. 기존 거래의 고정비 분류는 수정 시 유지한다. 정기 항목은 조회용이며 가계부 거래를 자동 생성하지 않는다.

### 가계부 분석 `/ledger/analysis`

```
ledger/analysis/page.tsx
  → GET /api/v1/ledger-transactions/summary?year=&month=
```

### 연말정산 카드 트래커 `/ledger/tax-card`

```
ledger/tax-card/page.tsx (및 홈 TaxCardSummary)
  → GET /api/v1/tax/card-tracker?year=
  → PUT /api/v1/tax/profile (총급여·자녀 수)
  → POST /api/v1/tax/reconcile (홈택스 간소화 자료 업로드 대사)
```

## 투자·계좌

암호화폐 거래소 계좌는 가계부 내부이체로 원화를 이동하고 투자 거래에서 코인을 매수·매도한다. 시세 갱신은 계좌의 거래소를 기준으로 빗썸 또는 업비트 공개 원화 시세를 조회한다. 수동 현재가는 자동 시세보다 우선한다.

```
/investment/page.tsx
  → GET /api/v1/accounts (목록)

/investment/accounts/[id]/page.tsx
  → GET /api/v1/accounts/[id]
  → GET /api/v1/account-types
  → GET /api/v1/investment-transactions?account_id=
  → GET /api/v1/ledger-transactions?account_id=
  → GET /api/v1/account-limits
  → GET /api/v1/snapshots/accounts/[id]
  → GET /api/v1/holdings (보유 지원 계좌)
  → POST /api/v1/holdings/refresh-prices (필요 시)
  → PATCH/POST/DELETE holdings, transactions, account, limits …
```

## 카드·부채

- `/api/v1/cards`
- `/api/v1/liabilities`, `…/transactions`, `…/installments`

---

## 건강 대시보드

```
GET /api/dashboard
  → lib/care/services/dashboard.getDashboardData
  → WeightRecord, RunningRecord, Meal/FoodEntry
  → calculations (체중·러닝·영양)
```

## 체중·러닝·식단

```
/weight        → /api/weight
/running       → /api/running, /api/running/types
/running-settings → /api/running/types (CRUD)
/diet          → /api/diet, /api/diet/entries
/food-settings → /api/diet/food-items
```

각 페이지는 Client Component에서 `fetch('/api/...')` (공용 API client 없음).

## 건강 설정

```
GET/PUT /api/settings  → UserSettings
/settings/health → HealthSettingsPanel
```

## Google Sheets (러닝)

```
GET  /api/integrations/google-sheets/status
GET  /api/integrations/google-sheets/settings
PUT  /api/integrations/google-sheets/settings
GET  /api/integrations/google-sheets/inspect
GET  /api/integrations/google-sheets/presets/daily-log-ko
POST /api/integrations/google-sheets/running/sync
  → running-sync: Prisma → 시트 upsert → UserSettings.googleSheetsLastSyncedAt
  → Daily_Log(날짜 upsert): DB 전 날짜 upsert + 오늘 행·오늘 구간은 2행 pin
```

자격 증명: `.env` 서비스 계정 + `UserSettings` 스프레드시트·헤더 매핑.

---

## 시드

`npm run db:seed` → `prisma/seed.ts` (자산 마스터) → `runCareSeed()` (`src/lib/care/seed.ts`).
