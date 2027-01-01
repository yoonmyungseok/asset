# M2-2·M2-3 구현 설계안

- 대상: [2027_tracking_plan.md](file:///Users/yoonms5319/Desktop/AI/asset/docs/2027_tracking_plan.md) M2-2(자녀 수별 기본한도), M2-3(현금영수증 플래그)
- 기준: 커밋 `248bbb9` + M1-2 DB 반영 완료 상태
- 상태: **구현·DB 반영·커밋 완료 (`6ca7055`)** — 이후 M2-1(`5723d26`)에서 기준표가 `confirmed`로 전환되고 대중교통 우대 항목이 삭제됨. 본문은 당시 설계 기록으로 보존한다.

> [!NOTE]
> 아래 본문은 M2-1(공식 기준 확정) 이전에 작성된 설계 시점 기록이다. 현행 확정 기준은 [tax-card-rules-2027.ts](../src/lib/data/tax-card-rules-2027.ts)와 [DATABASE.md](DATABASE.md), [API_V1.md](API_V1.md)를 기준으로 한다.

---

## 1. 현황 (코드·DB 확인 결과)

| 항목 | 현재 상태 |
|---|---|
| 기본한도 | `tax_card_rule_years`의 3개 컬럼(`base_limit_under_70m` / `_70m_to_120m` / `_over_120m`)을 `baseLimitFor()`가 총급여만으로 선택. 자녀 수 개념 없음 |
| 추가한도 | `extra_limit` 단일 값(전통시장·대중교통·도서공연 합산) |
| 프로필 입력 | `PUT /api/v1/tax/profile` 은 `year`, `total_salary` 만 받음. 2027 총급여는 입력됨(구간: 7천만 이하) |
| 현금 결제 | `payment_method = 현금` → 무조건 `DEBIT_CASH` 매핑(주석: "미발급분은 제외 처리"라 했으나 **미구현**) |
| 계좌이체 | 매핑 없음 → 미분류. 2026 기준 지출 82건 / 9,274,440원 (카드 156건 / 2,970,196원) |
| 현금 지출 | 현재 DB에 **0건** → 현금 매핑 의미 변경의 기존 데이터 영향 없음 |
| 태그 | 전통시장·도서공연 태그가 이미 `tag` 매핑 + 거래 폼 UI로 동작 |

참고(미검증): 앞선 검색 결과는 "총급여 7천만 이하 기준 무자녀 300만 / 1명 350만 / 2명 이상 400만"이라 했으나 **2차 출처**이고 다른 구간 값은 확인하지 못했다.

---

## 2. M2-2 자녀 수별 기본한도

### 2.1 설계 결정

| 결정 | 선택 | 이유 |
|---|---|---|
| 한도 저장 방식 | **신규 테이블 `tax_card_base_limits`** (연도 FK + 총급여 구간 + 자녀 수 하한 + 한도) | 컬럼 방식은 구간 3 × 자녀 구간 N개로 컬럼이 폭증. 세법 변경 시 행만 교체하면 되어 "수치는 코드가 아닌 데이터" 원칙과 일치 |
| 자녀 수 저장 위치 | `tax_card_rule_years.child_count` (기본 0) | 총급여가 이미 같은 행에 있음(연도별 프로필). 별도 프로필 테이블은 현재 규모에 과설계. 명칭 부채는 문서에 명시 |
| 기존 3개 컬럼 | **삭제하지 않고 deprecated 유지** | SQLite 컬럼 삭제는 테이블 재생성이 필요해 위험. 한 릴리스 뒤 별도 마이그레이션으로 제거 |
| 값 확정 | 시드는 `draft-assumption` 유지 | M2-1 게이트 |
| 자녀 정의 | 입력은 "공제 대상 자녀 수(정수)"만 받고 법적 정의는 UI 도움말에 "확인 필요"로 표기 | 연령 요건 등은 공식 확인 전 단정 불가 |

### 2.2 데이터 모델

```prisma
model TaxCardBaseLimit {
  id               Int     @id @default(autoincrement())
  rule_year_id     Int
  max_total_salary Int?    // null = 상한 없음. 구간 판정은 총급여 <= max
  min_child_count  Int     @default(0) // 이 값 이상 자녀 수에 적용 (가장 큰 값이 우선)
  base_limit       Int
  label            String?
  rule_year TaxCardRuleYear @relation(fields: [rule_year_id], references: [id], onDelete: Cascade)

  @@unique([rule_year_id, max_total_salary, min_child_count], map: "uq_tax_base_limit")
  @@map("tax_card_base_limits")
}
// TaxCardRuleYear: child_count Int @default(0) 추가, base_limits TaxCardBaseLimit[] 관계 추가
```

> [!WARNING]
> SQLite는 `NULL`을 UNIQUE에서 서로 다른 값으로 취급한다. `max_total_salary = null`(상한 없음) 행은 유니크 제약이 중복을 막지 못한다. 시드는 `findFirst` 후 갱신하는 방식으로 멱등성을 직접 보장하고, 이를 테스트한다.

### 2.3 한도 판정 (순수 함수로 분리)

```ts
// src/lib/services/tax-card-tracker.ts (또는 별도 util)
resolveBaseLimit(totalSalary: number | null, childCount: number, limits: BaseLimitRow[]): number | null
```

1. `totalSalary == null` → `null` (현재 동작 유지)
2. 총급여 이하인 `max_total_salary` 중 **가장 작은 값**의 구간 선택 (`null`은 마지막)
3. 그 구간 안에서 `min_child_count <= childCount` 중 **가장 큰 min_child_count** 행 선택
4. 일치 행이 없으면 레거시 3개 컬럼으로 fallback (마이그레이션 전환기 안전장치)

### 2.4 시드·기준표 변경

- `tax-card-rules-2027.ts`: `baseLimits[]`에 `childTiers: { minChildCount, baseLimit }[]` 추가
- 7천만 이하 구간: 위 미검증 값(300/350/400만)을 **가정치**로 입력
- 7천만 초과 구간: 자녀 차등 값을 모르므로 **기존 한도와 동일한 단일 행**으로 두고 `todos`에 "자녀 차등 확인" 추가
- 시드는 `base_limits` 행을 멱등 upsert, 기존 3개 컬럼도 계속 채워 둠(fallback용)

### 2.5 API·타입 변경

| 대상 | 변경 | 호환성 |
|---|---|---|
| `PUT /api/v1/tax/profile` | `child_count`(0~10 정수, **선택**) 추가. 생략 시 기존 값 유지 | 기존 호출 호환 |
| PUT 응답 | `{ year, total_salary, child_count }` | **필드 추가** — `tests/integration/tax-card-tracker.test.ts`의 `toEqual({year,total_salary})` 기대값 수정 필요 |
| `GET /tax/card-tracker` | `child_count`, `base_limit_label`(적용된 구간 설명) 추가 | 추가 필드 |
| `taxProfileUpdateSchema`, `taxTrackerResponseSchema`, `TaxCardTracker` 타입 | 위와 동기화 | |
| `updateTaxProfile` | `total_salary`/`child_count` 부분 갱신 지원 (현재는 `total_salary` 필수) | 스키마에서 둘 중 하나 이상 필수로 검증 |

### 2.6 UI (`/ledger/tax-card`)

- 총급여 입력 옆에 **자녀 수 입력**(0~10, 숫자) + "저장" 버튼 통합
- 한도 카드에 `기본 한도 3,500,000원 (총급여 7천만 이하 · 자녀 1명)` 형태로 구간 표시
- `status = draft-assumption`이면 한도 카드에 "가정치" 배지 표시(현재도 문구가 있으나 한도 카드 쪽 명시)

---

## 3. M2-3 현금영수증 플래그

### 3.1 방식 비교

| | A. 태그 `현금영수증` + 파생 키 (권장) | B. `ledger_transactions.cash_receipt_issued` 컬럼 |
|---|---|---|
| DB 마이그레이션 | **없음** | 필요 (모든 거래 조회에 영향) |
| 기존 구조와의 일관성 | 전통시장·도서공연 태그와 동일 패턴 | 별도 필드 |
| 미발급 **확정** 표현 | 불가 (태그 없음 = 미확인 → 미분류 배너에 노출) | 가능(true/false/null) |
| 가져오기(M5-3) | 태그 부착으로 처리 | 컬럼 매핑 |
| 구현·롤백 위험 | 낮음 | 중간 (§5 배포 순서 참고) |

**권장: A.** 현재 "미발급 확정"을 별도로 표현해야 할 필요가 약하고(미확인은 미분류 배너가 오히려 정리를 유도), 마이그레이션이 필요 없다. 미발급 확정 상태가 필요해지면 B로 올린다(태그 데이터를 컬럼으로 이관 가능).

### 3.2 분류 규칙 변경 (`resolveTransactionDeductionCode`)

1. 결제수단이 `현금` 또는 `계좌이체`이고 **카드가 없으며** 태그 `현금영수증`이 있으면 파생 키 `["cash_receipt", "issued"]`를 추가
2. 매핑 시드: `cash_receipt:issued → DEBIT_CASH`, **priority 25**
   - 전통시장(30)·도서공연(30)·대중교통(30~40)이 우선, 카드 타입(10)보다는 높음
3. **기존 `payment_method:현금 → DEBIT_CASH` 매핑 제거**
   - 이후 현금 결제는 태그가 있어야 공제 집계, 없으면 **미분류**(주석의 "미발급분 제외" 의도를 실제로 구현)
   - 2026 데이터에 현금 지출 0건이라 기존 수치 변화 없음
4. 카드 결제 거래에 태그가 붙어 있어도 파생 키가 생성되지 않아 **오분류되지 않음** (UI 제한에만 의존하지 않음)
5. `EXCLUDED` 우선 규칙은 그대로

### 3.3 변경 파일

| 파일 | 변경 |
|---|---|
| `src/lib/utils/tax-deduction-tags.ts` | `현금영수증` 태그 메타 추가(공제율은 기준표 `DEBIT_CASH`에서 읽음, 아이콘·안내문). 현재 `TaxDeductionTagName` 유니온과 카테고리 강조 로직 확장 |
| `src/components/ledger/TransactionFormModal.tsx` | 결제수단이 현금/계좌이체일 때만 "현금영수증 발급" 토글 표시. 카드 결제로 바꾸면 해당 태그 자동 해제 |
| `src/lib/services/tax-card-tracker.ts` | 파생 키 추가 |
| `prisma/seed.ts` | `cash_receipt:issued` 시드 추가, **`payment_method:현금` 제거** (§3.4) |
| `src/app/ledger/page.tsx` | 목록 배지에 `#현금영수증` 색상 추가 |
| `src/app/ledger/tax-card/page.tsx` | 미분류 배너에 "현금·계좌이체 거래는 현금영수증 태그가 필요" 안내 + 가계부 링크 |

### 3.4 시드의 "삭제" 처리

현재 시드는 `upsert`뿐이라 **행 삭제를 못한다.** `RETIRED_MAPPINGS = [{source_kind:'payment_method', source_value:'현금'}]` 목록을 두고 시드가 해당 행을 `deleteMany` 하도록 한다. 이는 **실제 DB 변경이므로 M1-2와 동일하게 백업 후 승인 절차**를 거친다.

---

## 4. 테스트 계획

| 구분 | 케이스 |
|---|---|
| 단위 `resolveBaseLimit` | 총급여 null / 7천만 정확히 / 7천만+1 / 1.2억 정확히 / 자녀 0·1·2·3명 / 구간에 자녀 행이 없을 때 fallback / 일치 행 없음 → 레거시 컬럼 |
| 단위 resolver (M2-3) | 계좌이체+태그 → `DEBIT_CASH`, 현금+태그 → `DEBIT_CASH`, 현금+태그 없음 → `null`, **신용카드+태그 → `CREDIT`(태그 무시)**, 전통시장+현금영수증 → `MARKET`, `EXCLUDED` 카테고리+현금영수증 → 제외 |
| 통합 시드 | 한도 행 멱등 2회 실행 동일, `max_total_salary=null` 행 중복 미생성, 현금 매핑 제거, 매핑 개수 기대값 갱신 |
| 통합 API | `PUT profile` 자녀 수 저장/생략 시 유지/음수·11 거부(422), 트래커가 자녀 수에 따라 `base_limit`·`expected_deduction` 상한 변경 |
| 유틸 | 태그 메타·병합·토글에 `현금영수증` 포함, 카드 결제 전환 시 태그 해제 |
| 회귀 | 기존 `tax-card-*` 테스트(시드 32건 기대값 등) 갱신 후 전체 통과 |

---

## 5. 배포 순서와 위험

> [!CAUTION]
> 이 저장소의 **자동 재배포 훅(`post-merge`)은 삭제되었으므로 커밋만으로 배포되지 않는다**. 배포는 테스트 통과 후 수동으로 `npm run build`와 PM2 `asset` 리로드를 실행한다. 운영 DB(`data/asset.db`)에 새 테이블·컬럼이 없는 상태에서 새 코드가 배포되면 트래커(M2-2)가 `tax_card_base_limits` 조회에서 실패한다.

권장 순서 (M2-2):
1. `data/asset.db` 백업 (M1-2와 동일 방식)
2. 사용자 승인 후 `npm run db:migrate`로 **추가형** 마이그레이션 적용(새 테이블·`child_count` 컬럼, 기존 컬럼 유지)
3. `npm run db:seed`로 한도 행 시드 (멱등 2회 확인)
4. 테스트·lint·tsc 통과 확인 후 커밋
5. 수동 배포: `npm run build` 성공 확인 후 `pm2 reload asset` 실행 (커밋만으로는 재배포되지 않음)

M2-3(권장안 A)는 스키마 변경이 없지만, `payment_method:현금` 제거 시드만 DB 반영 승인이 필요하다.

롤백: 마이그레이션이 추가형이므로 새 테이블/컬럼은 방치해도 무해하다. 코드는 `git revert`, DB는 백업 파일로 복원(영향: 이후 입력된 데이터 손실 가능 → 복원 전 현재 DB 재백업).

| 위험 | 대응 |
|---|---|
| 가정치가 확정값으로 오인됨 | UI "가정치" 배지, `status` 유지, M2-1 전 `confirmed` 금지 |
| 7천만 초과 구간 자녀 차등 미확인 | 단일 행 + todo 명시, M2-1에서 교체 |
| SQLite `NULL` 유니크 | 시드에서 직접 멱등 처리 + 테스트 |
| 현금 매핑 제거로 의미 변경 | 기존 현금 지출 0건 확인(완료), 미분류 배너로 가시화 |
| 태그 오입력(카드에 부착) | resolver에서 카드 존재 시 파생 키 미생성 |

---

## 6. 작업 분할과 완료 기준

| 단계 | 내용 | 완료 기준 |
|---|---|---|
| S1 | `resolveBaseLimit` + 기준표 구조 + 단위 테스트 (DB 무관) | 경계값 테스트 통과 |
| S2 | 스키마·마이그레이션 작성 + 시드 (코드만, **DB 미적용**) | 테스트 DB에서 마이그레이션·시드 통과 |
| S3 | API·검증·타입·트래커 연동 + 통합 테스트 | PUT/GET 케이스 통과 |
| S4 | M2-3 resolver·태그 유틸·시드 변경 + 테스트 | 카드 태그 무시 포함 케이스 통과 |
| S5 | UI(자녀 수 입력·한도 라벨·현금영수증 토글·배지) | `tsc`/`lint`/`npm test` 통과, 로컬 브라우저 확인 |
| S6 | **실제 DB 반영(백업 → 마이그레이션 → 시드)** | 반영 전후 행 수 비교, 멱등 2회, 트래커 API 정상 — **승인 필요** |
| S7 | 문서(API_V1, DATABASE, DATA 초안, 추적 문서) 갱신 후 커밋 | DoD 충족, **커밋 승인** |

공통 DoD: `tsc --noEmit`, `npm run lint`(오류 0), `npm test` 통과, 신규 로직 테스트, 문서 갱신. S6·S7은 별도 승인 후 진행.

---

## 7. 결정이 필요한 사항

1. **M2-3 방식**: 태그 방식(A, 권장) vs 컬럼 방식(B)
2. **현금 매핑 변경**: 현금 결제도 `현금영수증` 태그가 있어야 공제 집계되도록 바꿔도 되는지 (현재 현금 지출 0건)
3. **구현 시점**: M2-1(공식 기준 확인)을 먼저 할지, 구조(S1~S5)를 먼저 만들고 값만 나중에 교체할지 (권장: 구조 먼저, 값은 M2-1에서 교체)
4. 자녀 수 외에 한도에 영향을 주는 변수(예: 배우자 소득 등)가 있는지는 **공식 자료 확인 전이라 미반영**
