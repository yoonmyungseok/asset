# 자산 HTTP API (`/api/v1`)

응답 헬퍼: `src/lib/api/route-utils.ts`, 오류: `src/lib/api-error.ts`.  
검증: `src/lib/validations/*`.

## System

| Method | Path |
|--------|------|
| GET | `/api/v1/health` |
| POST | `/api/v1/setup/initialize` |
| GET | `/api/v1/backup` |
| POST | `/api/v1/backup/restore` |

`POST /api/v1/setup/initialize`는 기본 계좌 유형, 결제수단, 카테고리를 한 트랜잭션으로 초기화한다. 응답의 각 개수는 해당 요청에서 새로 생성한 항목 수다.

## Dashboard

| Method | Path |
|--------|------|
| GET | `/api/v1/dashboard/overview` |
| POST | `/api/v1/dashboard/refresh` |
| GET | `/api/v1/dashboard/net-worth-trend` |
| GET | `/api/v1/dashboard/cashflow-trend` |
| GET | `/api/v1/dashboard/account-performance` |

`GET /api/v1/dashboard/net-worth-trend`의 날짜 범위(`from_date`, `to_date`)는 `YYYY-MM-DD`로 지정할 수 있으며, 날짜만 지정하면 KST 일자 라벨을 포함 범위로 사용한다. 종료일 기본값은 오늘(KST)이다. `range=all`은 시작일 기본 제한을 해제한다. 조회 범위에 오늘이 포함된 경우에만 오늘 스냅샷을 갱신한다. `overview`와 AI 브리핑은 오늘(KST)보다 이전인 최신 스냅샷을 순자산 변동의 비교 기준으로 사용한다.

## Accounts & limits

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/accounts` |
| GET, PATCH, DELETE | `/api/v1/accounts/[accountId]` |
| POST | `/api/v1/accounts/[accountId]/deactivate` |
| GET, POST, PUT | `/api/v1/accounts/google-sheets` |
| GET, POST | `/api/v1/account-types` |
| GET, PUT | `/api/v1/account-limits` |
| DELETE | `/api/v1/account-limits/[limitId]` |
| GET, POST | `/api/v1/allocations` |
| PATCH, DELETE | `/api/v1/allocations/[allocationId]` |

`GET /api/v1/allocations`는 목표가 설정된 활성 계좌들의 목표 비중 목록과 합계(`total_weight_percent`, `is_balanced = 합계가 정확히 100%`, `unbalanced_by = 합계 − 100`)를 목표 비중 내림차순으로 반환한다. `POST`는 `account_id` 기준 upsert, `PATCH`는 비중·밴드 수정, `DELETE`는 삭제를 수행한다. 목표 비중·허용 밴드(±%p)는 0 이상 100 이하이며, 비활성 계좌 지정은 422로 거부된다. 행이 하나도 없으면 빈 목록과 합계 0을 반환한다.

## Holdings & investments

암호화폐 거래소 계좌 유형은 `CRYPTO_EXCHANGE`이며 기관은 `빗썸` 또는 `업비트`를 사용한다. 해당 계좌의 보유 종목은 `asset_class: crypto`, 심볼은 `BTC`처럼 원화 마켓 코인을 사용한다. 은행과 거래소 사이의 원화 이동은 가계부 내부이체로 기록한다.

거래소 매수는 수수료를 취득원가에 포함하며 매도는 수수료와 세금을 현금 수령액에서 차감한다. 코인별 거래 이력을 보존하기 위해 이후 매매가 있는 거래는 수정·삭제할 수 없고, 거래는 날짜순으로 입력한다. 거래 내역이 있는 코인의 수량과 원가는 보유 수정이 아닌 거래 수정으로 변경한다.

시세 갱신은 계좌에 지정된 거래소의 공개 원화 현재가를 사용하고 실패 시 기존 시세를 유지한다. 보유 종목에 수동 현재가를 설정하면 자동 시세보다 우선하며, 수동 현재가를 비우면 자동 시세를 사용한다. 코인 입출금, 코인 수수료와 자동 잔고 동기화는 지원하지 않는다.

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/holdings` |
| PATCH, DELETE | `/api/v1/holdings/[holdingId]` |
| POST | `/api/v1/holdings/refresh-prices` |

보유 종목 추가 시 같은 계좌에 동일한 종목코드의 주식이 있으면 기존 보유 수량에 합산하고 평균 매입단가를 수량 가중 평균으로 계산한다. 장부금액을 입력한 보유분은 해당 금액을 합산하며, 입력하지 않은 보유분은 수량과 평균 매입단가로 추정한다. 예금은 금리와 만기 구분을 위해 별도로 추가한다.
| GET, POST | `/api/v1/investment-transactions` |
| GET, PATCH, DELETE | `/api/v1/investment-transactions/[transactionId]` |

## Ledger

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/ledger-transactions` |
| PATCH, DELETE | `/api/v1/ledger-transactions/[transactionId]` |
| GET | `/api/v1/ledger-transactions/summary` |

`POST /api/v1/ledger-transactions`에 `type: "card_bill_payment"`, `card_id`, `transaction_date`, `amount`를 보내면 카드대금 납부를 등록한다. 활성 신용카드의 결제 계좌와 카드 부채를 한 DB 트랜잭션에서 같은 금액만큼 차감한다. 입력 금액은 0보다 커야 하며 기록된 카드 부채를 초과할 수 없다. 납부는 거래 목록과 출금 계좌 내역에 표시하고 가계부 지출, 예산, 대시보드 지출 및 카드 공제 계산에서 제외한다. 카드 사용 내역은 사용일의 지출로 집계한다.

납부 수정은 날짜·금액·적요·메모·태그를 지원하며, 삭제 시 당시의 결제 계좌와 카드 부채 금액을 복구한다. 납부의 카드와 출금 계좌는 수정할 수 없고 기존 거래 유형을 납부로 전환하는 기능은 제공하지 않는다. 이전에 지출로 등록한 카드대금 거래는 기존 분류를 유지하며, 새 거래에는 기존 `생활/카드대금` 지출 카테고리를 사용할 수 없다.

`GET /api/v1/ledger-transactions`는 각 항목에 원거래 연결 필드(`linked_transaction_id`, `linked_transaction_summary`), 정산 집계 필드(`settled_amount`, `settlement_count`, `net_amount`), 지출 통계 제외 여부(`exclude_from_stats`), 그리고 카드 요약(`card.is_group_card`)을 함께 반환한다. `POST /api/v1/ledger-transactions`와 `PATCH /api/v1/ledger-transactions/[transactionId]`는 `reimbursement_in` 유형에 한해 선택적으로 `linked_transaction_id`를 허용한다(미존재 원거래 `404`, 자기 참조·비정산 유형 지정·`expense`/`reimbursement_out` 외 대상·지출 제외 원거래 참조·누적 초과 정산·원거래 금액 축소 `400`, 정산 연결된 원거래 유형 변경 또는 지출 제외 전환 `409`). 또한 `type: "expense"`에 한해 `exclude_from_stats`를 허용한다(비지출 유형 지정 `400`, `exclude_from_stats: true` 시 `is_fixed: false` 강제). 모임통장 공동 체크카드(`card.is_group_card: true`) 결제 시 `exclude_from_stats` 미지정이면 서버가 자동으로 `true`, `account_id: null`로 정규화하며 계좌 잔액을 변동시키지 않는다. 원거래 삭제 시 DB `onDelete: SetNull`과 서비스 트랜잭션의 명시적 `updateMany`로 연결 정산의 `linked_transaction_id`를 `null`로 해제하며 정산 거래와 계좌 잔액은 보존한다.

`GET /api/v1/ledger-transactions/summary?year=&month=&group_by=category&basis=gross|net`은 지출 통계 제외(`exclude_from_stats: true`) 거래를 제외한 결제 총액(`total_expense`, `by_category`, `by_card`)을 유지하고, 정산(반환) 거래 분리 집계 필드(`reimbursement_out_total`, `reimbursement_in_total`, `linked_reimbursement_in_total`, `linked_out_repaid_total`, `unlinked_reimbursement_offset`, `unallocated_reimbursement_offset`, `net_expense`, `net_expense_cashflow`, `by_category_net`)와 월 잉여금 우선순위 배분 결과(`surplus_allocation`)를 함께 반환한다. 월 예산(`budgets`), 적자 대응(`deficit_response`), 대시보드(`overview`, `cashflow-trend`), 비상금 평균 지출 산정(`dashboard-insights`), AI 자산 보고서(`asset-report-builder`) 역시 `exclude_from_stats: false` 지출만 집계한다.
`basis`(기본 `gross`, 그 외 `422`)는 `deficit_response`의 `budget_overruns`·`top_increases`·`fixed_expense` 계산 기준을 결정하며, 적자 판정(`is_deficit`, `deficit`)과 `surplus_allocation`은 항상 `net_expense` 기준이다. 실소비 계산은 원거래 연결 정산(G1: 원거래 귀속월·카테고리 직접 차감)과 대납 회수(G2: 실소비 차감 및 G3 상계 제외)를 분리하고, `linked_transaction_id IS NULL`인 기존 거래(G3)에만 현행 `max(0, unlinked_in - unlinked_out)` fallback을 적용한다. 연말정산 카드 트래커(`GET /api/v1/tax/card-tracker`)는 기존과 동일하게 결제 총액(`type=expense`) 기준이며 `reimbursement_in`을 차감하지 않는다.
`surplus_allocation`은 실소비 기준 잉여금(`total_income - net_expense`)을 비상금(최근 6개월 평균 지출 × 6개월 목표 부족분) → 고금리 부채(연 7% 이상, 금리 내림차순) → 연금 세액공제 한도(`IRP`·`PENSION_SAVINGS` 당해 연도 잔여 한도) → `ISA` 당해 연도 잔여 한도 → 일반 투자 순으로 배분하고, 각 단계의 근거 수치(`emergency_fund`, `avg_monthly_expense`, 잔여 한도)와 미배분 사유(`skipped_reason`)를 포함한다. 일반 카드대금(`type = "credit_card"` 또는 연결된 신용카드가 있는 활성 부채)은 고금리 상환 대상에서 제외하고 `debts.items`에 `is_card_balance: true`·`skipped_reason: "CARD_BALANCE"`로 따로 표시하며, 금리 정보가 없는 일반 대출만 `NO_RATE`로 분류한다.
`POST /api/v1/ledger-narration`은 `{ year, month, provider? }`를 받아 해당 월의 규칙 결과 집계(`surplus_allocation`·`deficit_response` 수준, 원거래 행·계좌 식별자 제외)를 문장으로 변환해 `{ year, month, text, source, model? }`로 반환한다. `provider`는 `ollama`(기본값, 기존 호환) / `gemini` / `auto`를 지원한다. `ollama` 분기에서는 코드 레벨 루프백(`127.0.0.1`·`localhost`·`::1`) 강제(`assertLoopbackUrl`)를 그대로 유지하며, `gemini`/`auto` 분기에서는 구독명 제거 및 비식별 가드 통과 후 Gemini 무료 6모델 체인 → 로컬 Ollama → 결정적 템플릿 순으로 폴백한다. `source`는 `gemini` | `llm` | `template`이다. `/ledger/analysis`의 "문장으로 보기" 버튼이 이 API를 호출한다. 일반 카드대금(`CARD_BALANCE`)은 카드 이름을 보내지 않고 건수·잔액 합계(`card_balance_count`·`card_balance_total`) 집계로만 포함하며, 템플릿 폴백 문장에는 "일반 카드대금 N건 …금액…은 다음 결제일에 납부 예정이라 고금리 상환 대상에서 제외됩니다." 한 줄이 덧붙는다.

`deficit_response`는 같은 월의 적자 대응 추천 근거다. 적자 판정(`is_deficit`)만 실소비 기준이고, ① 예산 초과 목록(`budget_overruns`, M3-1 예산 기준, 없으면 `skipped_reason: NO_DATA`) ② 직전 3개월 평균 대비 증가 상위 3개(`top_increases`, 평균 0원은 `change_rate_percent: null` + `is_new`) ③ 고정비 비중(`fixed_expense`, `fixed_ratio_percent`) ④ 구독 목록(`subscriptions`, 활성 정기 지출 중 `문화/구독`·최상위 `구독`, 연 단위 월 환산)을 근거 수치와 함께 반환한다. 흑자·균형 달에도 근거 수치는 그대로 계산하고 `skipped_reason: NO_DEFICIT`으로 구분한다. `/ledger/analysis`의 "적자 대응 추천" 카드가 이 필드를 표시한다.

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/budgets` |
| PATCH, DELETE | `/api/v1/budgets/[budgetId]` |
| POST | `/api/v1/ledger-narration` |

`GET /api/v1/budgets?year=&month=&basis=gross|net`은 해당 월의 예산별 실적(`budget`, `spent`, `usage_rate_percent = spent ÷ budget × 100`(소수 둘째 자리, 예산 0원이면 `null`), `overrun = max(0, spent − budget)`, `is_overrun`)을 초과액 내림차순으로 반환한다. `basis`(기본 `gross`, 그 외 `422`)가 `net`이면 원거래 귀속월 기준 연결 정산 차감 후 실소비(`G1`만 반영)로 계산하며, 미연결 정산액(`U_M`)은 개별 예산에서 임의 차감하지 않고 응답 최상위 `unallocated_reimbursement_offset`으로 분리 반환한다. 비소비성 시스템 카테고리(`내부이체`, `반환예정`)는 조회 결과 및 `deficit_response.budget_overruns` 입력에서 제외된다. `POST`는 `(category_id, year, month)` 기준 upsert이며, `PATCH`는 금액 수정, `DELETE`는 삭제를 수행한다. 예산은 `내부이체`·`반환예정`을 제외한 최상위(`parent_id = null`) 지출(`type = expense`) 활성 카테고리에만 설정할 수 있고, 잎 카테고리나 `내부이체`·`반환예정` 지정은 422로 거부된다.

## Categories, tags, payment methods

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/categories` |
| PATCH, DELETE | `/api/v1/categories/[categoryId]` |
| POST | `/api/v1/categories/seed` |
| GET, POST | `/api/v1/tags` |
| DELETE | `/api/v1/tags/[tagId]` |
| GET, POST | `/api/v1/payment-methods` |
| DELETE | `/api/v1/payment-methods/[methodId]` |

## Cards & liabilities

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/cards` |
| PATCH, DELETE | `/api/v1/cards/[cardId]` |
| GET, POST | `/api/v1/cards/[cardId]/benefits` |
| PATCH, DELETE | `/api/v1/cards/[cardId]/benefits/[benefitId]` |
| POST | `/api/v1/cards/seed-benefits` |
| GET, POST | `/api/v1/liabilities` |
| PATCH, DELETE | `/api/v1/liabilities/[liabilityId]` |
| GET, POST | `/api/v1/liabilities/[liabilityId]/transactions` |
| GET, POST | `/api/v1/liabilities/[liabilityId]/installments` |
| PATCH, DELETE | `/api/v1/liabilities/[liabilityId]/installments/[installmentId]` |
| POST | `/api/v1/liabilities/[liabilityId]/installments/[installmentId]/pay` |

`GET /api/v1/cards`는 각 카드에 `is_group_card`(모임통장 공동 체크카드 여부, 기본 `false`)를 포함한다. `POST /api/v1/cards`·`PATCH /api/v1/cards/[cardId]`는 `card_type: "debit"` AND `is_group_card: true`일 때 `linked_account_id: null`을 허용·강제하며, 신용카드에 `is_group_card: true` 지정 또는 모임 체크카드에 `linked_account_id` 동시 지정은 `400`, 거래가 1건 이상 존재하는 카드의 `is_group_card` 변경은 `409`로 거부한다.

## Tax card tracker (연말정산)

| Method | Path |
|--------|------|
| GET | `/api/v1/tax/card-tracker?year=` |
| PUT | `/api/v1/tax/profile` |
| POST | `/api/v1/tax/reconcile` |
| GET | `/api/v1/tax/saving-simulation?year=&pension_savings_contribution=&irp_contribution=&isa_conversion_amount=&productive_isa_contribution=&is_youth=` |
| GET | `/api/v1/year-end-checklist?year=&month=` |

집계: 총급여 × 25% 시작선 초과분을 유형별 금액 비례로 배분해 공제율 적용(단순화 가정).
수치는 `tax_card_*` 기준표(M2-1 확정값, `npm run db:seed`로 투입)에서 읽는다.
`PUT /api/v1/tax/profile`은 `year`와 함께 `total_salary`·`child_count`(0~10, 공제 대상 자녀 수)를 부분 갱신할 수 있다.
`GET /api/v1/tax/card-tracker`는 자녀 수(`child_count`), 적용된 기본한도 라벨(`base_limit_label`), 기준표 상태(`status`), 카드 전환 시나리오(`scenario`: `phase`·`recommended_payment`·`remaining_to_threshold`·`remaining_deduction_limit`·`summary`), 미분류 지출 건수(`unmapped_count`)와 금액(`unmapped_total`), 그리고 지출 통계 제외(모임카드 등) 거래 중 공제 대상에 포함된 합계(`excluded_stats_eligible_total`)·건수(`excluded_stats_eligible_count`)를 함께 반환한다. `exclude_from_stats: true` 지출도 `type: "expense"` 전체 집계 대상에 포함되어 홈택스 대사(`POST /api/v1/tax/reconcile`)와 일치한다. 카테고리 매핑은 `category_path`(`부모/잎`)를 우선 사용하고 다른 부모 아래 동명 잎에는 하위 호환용 `category` 잎 매핑이 전파되지 않도록 차단하며, 현금·계좌이체·선불(`네이버페이`·`상품권`·`지역화폐`)은 카드가 없고 `#현금영수증` 태그가 있는 거래에만 `cash_receipt:issued` 파생 키로 `DEBIT_CASH`를 적용한다.
`POST /api/v1/tax/reconcile`은 `multipart/form-data`(`year`, `file`: `.xlsx`/`.csv`/HTML `.xls`, 최대 10MB)로 홈택스 간소화 자료를 메모리에서 파싱해 유형별 앱 집계와 차이·차이율(±1% 허용 오차 판정) 및 차이 원인 후보(`discrepancy_causes`)를 반환한다(DB 무변경).
`GET /api/v1/tax/saving-simulation`은 카드 예상 소득공제(`expected_deduction`)에 총급여 기준 간이 한계세율(5,000만원 이하 6.6%·8,800만원 이하 16.5%·1.5억원 이하 26.4%·초과 38.5%, 지방소득세 포함 추정치)을 곱한 절세액, 연금저축(`pension_savings_contribution`, 단독 600만원 한도)·IRP/DC 추가납입(`irp_contribution`, 합산 900만원 한도, 하위 호환용 단일 `pension_contribution`도 지원)·ISA 전환액(`isa_conversion_amount`, 전환액 10%·최대 300만원 추가 한도)에 세액공제율을 적용한 세액공제액, 그리고 청년(`is_youth=true`, 만 15~34세·병역 최대 6년 미산입) 대상 **IRP 16.5% 우대**(소득세법 제59조의3 제1항)와 **생산적금융 ISA 10% 소득공제**(`productive_isa_contribution`, 총급여 7,500만원 이하·연 최대 200만원, 조특법 제91조의29)를 합산한 예상 환급액(`total_saving`)을 반환한다. 입력 생략 시 DB의 연금저축·IRP·생산적금융 ISA 기납입 합계를 기본값으로 사용하며, 총급여 미입력 시 카드·생산적금융 ISA 절세액과 합계는 `null`이고 `warnings`에 `NO_SALARY`를 담는다. 전부 참고용 추정치이며 `/ledger/tax-card`의 통합 절세 시뮬레이터 섹션이 이 API를 호출한다.
`GET /api/v1/year-end-checklist`는 연말 시즌(10~12월, `month` 생략 시 현재 월) 홈 카드용 점검 목록을 반환한다. 연금저축·IRP 활성 계좌의 해당 연도 한도·납입 합계 잔여(`PENSION_REMAINING`), ISA(일반 `ISA` + 생산적금융 `PRODUCTIVE_ISA`) 활성 계좌의 한도·납입 합계 잔여(`ISA_REMAINING`), 카드 25% 시작선 잔여(`CARD_THRESHOLD`)를 `warning`으로, 소진·달성·한도 정보 없음은 `info`로 구분한다. 1~9월에는 `visible=false`와 빈 `items`를 반환해 홈에서 숨긴다. 전부 참고용 추정치이며 홈의 연말 체크리스트 카드가 이 API를 호출한다.

홈 카드는 브라우저의 현재 연도가 조회된 귀속연도와 같고 현재 월이 응답의 월과 일치하는 10~12월에만 표시한다. 귀속연도는 현재 `TAX_TRACKER_YEAR`(2027)이며 API에서 임의 연도·월을 명시해 조회하는 기능은 별도다. 날짜가 바뀌면 홈 카드는 날짜를 다시 확인하고 체크리스트를 재조회한다.

## Recurring items

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/recurring-items` |
| PATCH, DELETE | `/api/v1/recurring-items/[itemId]` |
| POST | `/api/v1/recurring-items/generate` |

정기 항목은 한눈에 확인하는 목록으로, 가계부 거래를 생성하지 않는다. `income` / `expense` / `transfer`(내 계좌 간 이체) 유형을 지원하며 `day_of_month` 오름차순으로 조회한다. `transfer` 항목은 시스템 `내부이체` 카테고리와 `계좌이체` 결제수단을 자동 연결한다. 기존 `generate` API는 HTTP 410을 반환하며, 대시보드 새로고침 응답의 `recurring_generated`는 호환성을 위해 0을 반환한다. 기존 가계부 거래는 변경하지 않는다.

## Snapshots & reference

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/snapshots/daily` |
| GET | `/api/v1/snapshots/accounts/[accountId]` |
| GET | `/api/v1/institutions` |

신규 순자산·계좌·부채 스냅샷의 일자는 KST로 결정하며, 저장 시 날짜 라벨을 같은 날짜의 UTC 자정으로 인코딩한다. 기존 스냅샷의 일자와 값은 일괄 변환하지 않는다. `POST /api/v1/snapshots/daily`와 대시보드 새로고침은 오늘 스냅샷을 갱신한다. `GET /api/v1/snapshots/daily`는 읽기 전용이며, 계좌 스냅샷 조회는 요청 범위에 오늘이 포함된 경우에만 오늘 스냅샷을 갱신한다.

`institutions`는 DB가 아니라 `src/lib/data/institutions.ts` 정적 목록을 반환한다.

## AI 분석 (브리핑)

| Method | Path |
|--------|------|
| GET, POST | `/api/v1/ai/briefing` |

`GET /api/v1/ai/briefing?type=monthly&year=&month=`는 `data/ai-cache/`(또는 `AI_CACHE_DIR`)의 캐시 파일만 읽어 반환한다(외부 LLM 호출 0회, 캐시 미스 시 `cached: false`, `report: null`). `type`은 `monthly` | `weekly` | `portfolio` | `tax`(기본 `monthly`).

월간 응답의 `monthly_comparison`에는 수입·실소비의 현재 및 이전 비교 기간과 금액이 담긴다. 월중에는 해당 일자까지, 지난 월에는 각 월 전체를 비교하며 전월에 해당 일자가 없으면 말일까지 비교한다. 실소비는 가계부 분석과 같은 원거래 연결 정산 기준이다. 연결된 반환입금은 실제 입금 월과 관계없이 원거래에 귀속되며 미연결 정산은 해당 월 집계 규칙을 따른다. 비교 정보가 없는 기존 캐시는 `null`을 반환한다. `created_at`은 생성 시각이다. 가계부 월 집계는 해당 월 전체이고 비교 구간은 별도로 표시한다.

`POST`에 `Accept: application/x-ndjson`을 지정하면 단계 이벤트(`building`, `cache`, `gemini`, `ollama`, `template`)와 최종 `result` 또는 일반화된 `error`를 줄 단위 JSON으로 반환한다. `gemini` 단계에는 현재 시도 순서와 전체 모델 수를 `attempt.current`, `attempt.total`로 포함한다. 연결이 끊겨도 서버 측 생성이 계속될 수 있다. 공급자 실패는 원본 오류나 입력 없이 고정된 유형만 서버 로그에 기록한다. 일반 요청은 기존 JSON 응답을 유지한다.

`POST /api/v1/ai/briefing`은 `{ type?, year?, month?, provider?, force? }`를 받아 ① 비식별 통합 페이로드 생성(`buildSanitizedAssetReport`, 직전 캐시 요약 `prev_summary` 비식별 재검증 포함) ② SHA-256 입력 해시 캐시 확인 ③ 캐시 미스 또는 `force: true` 시 다단계 폴백(`Gemini 무료 6모델 → 로컬 Ollama(루프백) → 결정적 템플릿`)을 실행해 `{ cached, report_type, period_key, source, model, attempted_models, input_hash, created_at, report }`를 반환한다. 금지 6대 항목 위반(`SanitizeViolationError`) 시 폴백 없이 `422`로 즉시 차단한다. 페이로드의 `cashflow.surplus_allocation`에는 일반 카드대금(`CARD_BALANCE`)의 건수·잔액 합계(`card_balance_count`·`card_balance_total`)도 카드 이름·식별자 없이 포함한다.

### 1억 모으기 목표

| Method | Path |
|--------|------|
| GET, PUT | `/api/v1/savings-goal` |
| GET, POST | `/api/v1/savings-goal/coach` |
| GET, POST | `/api/v1/savings-goal/coach/advice` |

`GET`은 한국 시간 기준일 `as_of_date`, 현재 선택 가능한 활성 `accounts`, 저장된 `goal`과 계산된 `progress`를 반환한다. 미설정 상태는 `goal`과 `progress`가 `null`이다. 저장된 계좌가 해지되거나 삭제되면 `unavailable_account_ids`를 반환하고 `progress`는 `null`이다.

`PUT`은 `{ target_amount, target_month, account_ids, purpose? }`를 받아 현재 목표 한 건을 생성하거나 교체한다. `target_amount`는 원 단위 양의 정수 문자열, `target_month`는 이번 달을 포함한 이후의 `YYYY-MM`, `account_ids`는 활성 계좌 ID 한 개 이상, `purpose`는 선택값(`housing` \| `retirement` \| `emergency` \| `family` \| `general` \| `null`)이다. 성공하면 `204`, 잘못된 조건은 `422`를 반환한다. 1억 원은 화면 입력의 초기값이다.

진행률은 포함 계좌의 현금·보유 자산 평가액으로 계산한다. 필요 월 적립액은 다음 달부터 목표월까지의 개월 수로 남은 금액을 나눈 뒤 원 단위로 올림한다. 예상 달성월은 최근 완료 3개월에 모두 가계부 내 목표 계좌 안팎을 오간 이체 기록이 있는 경우 계산한다. 목표 계좌끼리의 이체를 상쇄하고, 같은 출금·입금 계좌 조합이 한 달에만 나온 유입은 반복 적립액에서 제외한다. 월별 순적립액의 중앙값이 양수이면 다음 달부터 그 속도로 적립한다고 가정한다. 기록 부족, 순적립액 0 이하, 계산 범위 초과, 목표 달성 여부는 `progress.forecast`로 구분한다. 미래 투자 수익률은 0%로 가정한다. 조회·저장 모두 외부 AI를 호출하지 않는다.

`GET /api/v1/savings-goal/coach`는 저장된 행동과 종료된 실행월의 적립 비교를 조회한다. `POST`는 한국 시간 기준 다음 달에 실행할 행동을 저장한다. 직전 완료 월의 예산 대비 연결 정산 반영 실소비 초과 항목 중 최대 2개를 선택하며, 초과 항목이 없으면 `422`를 반환한다. 같은 월과 계좌 구성으로 재요청하면 기존 제안을 유지한다. 목표 계좌의 직전 완료 월 순이체를 기준으로 저장하고 실행월이 끝나면 해당 월 순이체와 비교한다. 기록이 없는 월은 확인 불가이며, 계좌 구성이 변경되거나 계좌를 사용할 수 없으면 비교를 보류한다. 수치는 일회성 이체를 포함한다.

`current_proposal`에는 다음 달 제안과 함께 표시할 이번 달 행동이 담긴다. 이번 달 행동이 `proposal`과 같으면 중복을 피하기 위해 `null`이다.

`GET /api/v1/savings-goal/coach/advice`는 `data/ai-cache/savings-coach-YYYY-MM.json`(또는 `AI_CACHE_DIR`)의 캐시 파일만 읽어 반환한다(외부 LLM 호출 0회, 캐시 미스 시 `cached: false`, `advice: null`). `POST /api/v1/savings-goal/coach/advice`는 `{ provider?, force? }`를 받아 목표 진행률·목적(`purpose`)·계좌 유형 집계·직전 완료 월 현금흐름/예산 초과·월간 행동 비교를 비식별 페이로드로 구성한 뒤 3중 비식별 가드 → SHA-256 해시 캐시 → 다단계 폴백(`Gemini 무료 6모델 → 로컬 Ollama(루프백) → 결정적 템플릿`)으로 AI 조언을 생성해 반환한다. 목표 미설정·사용 불가 계좌·비식별 가드 위반 시 `422`를 반환한다.

## Market

| Method | Path |
|--------|------|
| GET | `/api/v1/market/search` |
| GET | `/api/v1/market/quote/[symbol]` |

쿼리 파라미터·body 스키마는 각 `route.ts`와 `src/lib/validations`를 참고한다.

라우트 목록은 `src/app/api/v1/**/route.ts` 기준 — **2027-01-02** 현행화 (모임통장 공동 체크카드 `is_group_card`·`exclude_from_stats`·연말정산 `excluded_stats_eligible_*` 및 더치페이 `linked_transaction_id` · `basis=gross|net` · AI 브리핑 `/api/v1/ai/briefing` · `ledger-narration` provider 확장 반영).
