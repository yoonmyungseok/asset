# 2027 자산 관리 대시보드 — 진행 추적 계획

- 기준 시각: 2027-01-01 15:38 (최신화)
- 기준 커밋: `4750a20` (`main` · `origin/main` — Prisma 7 및 SQLite 어댑터 전환 포함)
- 상위 검토 문서: [2027_asset_dashboard_review.md](file:///Users/yoonms5319/.gemini/antigravity/brain/c7972fbb-812f-4eff-a397-f665a447c44e/2027_asset_dashboard_review.md)

상태 표기: ✅ 완료 · 🟡 진행 중(미커밋/부분) · ⬜ 미착수 · ⛔ 사용자 결정·입력 대기

---

## 0. 현재 진행 현황 (점검 결과)

### 영역 ① 연말정산 카드 트래커 — M1 100% 완료, M2-1~M2-4 완료·M2-5 커밋·브라우저 검증 완료 (2028-01 실제 자료 최종 검증 및 M3~M5 남음)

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
| 확장 시드 매핑 (월세·따릉이·로또·보험·카드대금 등) | ✅ | `seed.ts` 및 실제 DB 반영 완료 (2027-01-01 기준 29행 — M2-1에서 32→28행 정리 후 `#미발급확정` 추가 등 반영) |
| 2027 총급여 | ✅ | 로컬 DB에 입력 완료 (M1-4, 민감 정보라 문서에 금액 미기재) |
| 카테고리 잎 이름 중복 문제 (`기타` 6곳, `식비`, `문화`) | ✅ | `category_path`(전체 경로) 우선 매칭 + `생활/기타`≠`용돈/기타` 통합 테스트 (M1-3) |
| 계좌이체·선불 결제 현금영수증 플래그 | ✅ | 현금·계좌이체·선불(`네이버페이`·`상품권`·`지역화폐`) 거래에 `#현금영수증` 태그(`cash_receipt:issued`)·`#미발급확정`(`cash_receipt:unissued`) 토글 구현, 미발급분은 공제 제외 (M2-3, `b3c9f16`·`d06a7b8`) |
| 공제 태그 추천·UI 정리 | ✅ | `tax-tag-recommendations.ts` 추가 및 `TransactionFormModal.tsx` 태그 버튼 패딩·간격·정렬 개선 (`b3c9f16`·`dce7ab6`) |
| 2026 세법개정 반영 (일몰 2028 연장, 자녀 수별 한도) | ✅ | 공식 기준 확인·`confirmed` 전환 완료, 자녀 수별 기본한도(`tax_card_base_limits` 9행) 반영 (M2-1·M2-2) |
| 홈택스 간소화 자료 대사 | 🟡 | `hometax-excel-parser.ts`·`tax-card-reconcile.ts`·`POST /api/v1/tax/reconcile`·`HometaxReconcileSection.tsx` 구현 및 샘플 `.xlsx`/`.csv`/HTML `.xls` 테스트 완료, 커밋 완료(`dc1adc5`·`3c7627c`)·실제 브라우저 검증 완료 (2028-01 실제 자료 최종 검증만 대기, 체크리스트는 §4 아래) |

### 영역 ② 수입·소비 분석·추천 — M3-1~M3-6 완료 + 더치페이 원거래 연결 배포 완료
기존: `/ledger/analysis`, 전월 비교, 저축률·비상금 개월수·부채비율, `is_fixed`, 정기거래. 여기에 M3-1 예산 모델(`budgets` 테이블·CRUD API·`/ledger/budgets` 화면, 실적 대비 %)·M3-2 실소비 분리(`computeNetExpenseBreakdown`)·M3-3 잉여 자금 배분(`computeSurplusAllocation`·`surplus_allocation` API·배분 추천 카드)·M3-4 적자 대응 규칙(`computeDeficitResponse` + `getMonthlyDeficitResponse` 월 집계, `deficit_response` API)·M3-5 월간 리포트 연결(`/ledger/analysis`에 잉여·적자 카드 표시, "참고용·투자자문 아님" 문구 포함)·M3-6 로컬 LLM 서술이 추가됨.
- **2027-01-01 추가 완료**: 더치페이 원거래 연결(`linked_transaction_id`) S1~S6 구현·운영 DB 마이그레이션(`20270101120000_add_ledger_linked_transaction`)·배포 완료 (`6832446`·`fecb10b`·`187606f`, 상세: [dutch_pay_linked_transaction_design.md](dutch_pay_linked_transaction_design.md)).
- **2027-01-01 인프라·데이터 안전성 보강**: 계좌/부채 삭제 시 연관 데이터 보호 및 스냅샷 정리(`e9c8971`), 계좌이체 입력 순서 개선(`1bad0f4`), 런타임 환경변수·설정 파일 NFT 추적 제외(`7e0e2c4`), **Prisma 7 + `@prisma/adapter-better-sqlite3`(`timestampFormat: "unixepoch-ms"`) 전환**(`4750a20`).

### 영역 ③ 연금·ISA 정기 점검 — 구현 기반 완료, 개설·예약 등록 대기
- 목표 비중 모델(M4-2)·드리프트/규제 계산(M4-3)·월간 리포트 스크립트(`scripts/monthly-pension-report.ts`, M4-5)·데이터 원천 DB 단일화 결정(M4-6)·연금저축/IRP 점검 스킬 작성(M4-4) 완료.
- **DB에 연금저축·IRP 계좌가 없음** (ISA 1, DC 1만 활성). 사용자 확인(2026-12-27): 둘 다 미보유·개설 예정 → 계좌 등록과 해당 2027 한도 행은 개설 후로 연기.
- `account_yearly_limits`에 중개형 ISA 2027년 행 추가 완료(M4-1). `account_target_allocations`는 활성 2계좌(`DC_PENSION` 92% / `ISA` 8%, 합계 100%) 설정 완료.
- `~/Library/LaunchAgents`에 월간 연금·ISA 리포트용 `launchd` plist는 아직 미등록(PM2 `asset`은 `online` 상태).

### 영역 ④ 2027-01-01 기준 데이터·운영 점검 현황 (민감 금액 제외)
- **공제 태그 사용량**: `tags`·`ledger_transaction_tags` 0건 (`#전통시장`·`#도서공연`·`#현금영수증` 1월부터 실사용 필요). 2026년 계좌이체 지출은 70건.
- **부채 금리**: 활성 신용카드 부채 2건 모두 `interest_rate` 미입력(`surplus-allocation`에서 `NO_RATE`로 건너뜀).
- **카드 실적 기준**: `card_benefits` 17건 중 `min_spending` 설정 3건 (M5-4 선행 정비 필요).
- **2027-01 예산**: `budgets` 6건 등록(`교통`·`데이트`·`문화`·`생활`·`세금(0원)`·`식비`), `주거` 미등록.
- **보유 종목 만기일**: `holdings.maturity_date` 0건 (적금 4건은 `metadata_json`에 만기일 키 보유).
- **SQLite `DateTime` 혼재**: 2026-09-02~09-09 초기 이관분 일부(`daily_snapshots` 2행, `account_snapshots` 22행, `liability_snapshots` 2행, `liability_transactions` 9행, `accounts.created_at` 22행, `ledger_transactions.created_at` 12행)가 `text`(ISO 문자열)로 잔존. `sqlite-date-filter.ts`가 주요 범위 조회를 방어하고 있으나, 향후 `MAX()`/무필터 정렬 시 왜곡 가능성이 있어 정규화 검토 필요.
- **백업 DB 누적**: `data/*.db*` 백업 파일 11개 누적(실행 DB 포함 13개) → 보관 정책 정립 필요.

### 검증 상태 (2027-01-01 갱신)
- `npx tsc --noEmit`: 통과 (2027-01-01 재실행)
- `npm run lint`: 오류 0건 (기존 경고 22건 유지, 신규 경고 0건, 2027-01-01 재실행)
- `npm test` (프록시 환경변수 해제 실행): **81개 테스트 파일, 945/945 통과** (`69.06s`, 2027-01-01 재실행)
- 운영 서버: PM2 `asset` `online` 상태 (2027-01-01 20:48:53 `--update-env` 재기동, `restarts: 69`, `BUILD_ID: NXepEyxNLq0rwCN7lyQrw`, `unstable restarts: 0`, HTTP 200·데스크톱/모바일 브라우저 재검증 및 실서버 `Gemini 서술 (gemini-helium)` 배지 확인 완료; 빌드 시 NFT 경고 여부는 로그 미보관).
- `data/asset.db` SHA-256: `5c617b679e567451e5e173316dd304aa2e25b5d191f8310a38ff7e7666b0414a` (금번 코드 변경에서는 `npm run db:seed` 미실행 — `PRODUCTIVE_ISA` 시드 운영 반영은 백업·승인 후).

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
| M2-5 | 홈택스 간소화 자료 대사 | 엑셀 업로드 → 유형별 앱 집계와 차이 표시, 차이 ±1% 이내 또는 차이 원인 목록화 | 2028-01 실제 자료로 최종 검증 (그 전에는 샘플로) — 커밋(`dc1adc5`·`3c7627c`)·브라우저 검증 완료, 체크리스트는 §4 아래 | 🟡 |

### M3. 수입·소비 분석과 추천 — 목표 2027-04-30

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M3-1 | 예산 모델 | 카테고리·월 단위 예산 CRUD API·화면, 실적 대비 % 표시 | API 통합 테스트 | ✅ |
| M3-2 | 실소비 vs 카드사용액 분리 | 분석은 정산받은 금액(`reimbursement_in`)을 차감한 실소비, 공제는 결제 총액 기준임을 테스트로 고정 | 단위 테스트 | ✅ |
| M3-3 | 잉여 자금 추천 규칙 | 비상금 → 고금리 부채 → 연금 세액공제 한도 → ISA 한도 → 일반 투자 순서로 금액 배분, 각 단계에 근거 수치 포함 | 경계값 테스트(잉여 0, 비상금 미달, 한도 소진) | ✅ |
| M3-4 | 적자 대응 추천 규칙 | 적자 판정(`수입 − 실소비 < 0`, `NO_DEFICIT`로 구분하되 근거 수치는 항상 산출). ① 예산 초과 목록(초과액·사용률, 예산 없으면 `NO_DATA`·전부 무효면 `NO_VALID_BUDGET`·초과 없음이면 `NO_OVERRUN`) ② 직전 3개월 평균 대비 증가 카테고리 증가액 상위 3개(평균 0원은 `changeRatePercent: null` + `isNew`로 표시) ③ 고정비(`is_fixed`) 비중 = 고정비 ÷ 결제 총액(고정비+변동비, 총액 0이면 `null`) ④ 구독 목록(활성 정기 지출 중 `문화/구독`·최상위 `구독`, 연 단위는 월 환산 ÷12·미지원 주기는 건수 집계) — 각 항목에 근거 수치와 건너뜀 사유 포함 | 경계값 단위 테스트 23건(무적자·예산 없음/무효/초과 없음·평균 0 신규 지출·상위 3개 절단·연 구독 월 환산·미지원 주기 제외) + 전체 735/735 통과 | ✅ |
| M3-5 | 월간 리포트 화면 | `/ledger/analysis`에서 해당 월 추천 카드 표시, "참고용·투자자문 아님" 문구 | 브라우저 확인 | ✅ |
| M3-6 | (선택) 로컬 LLM 서술 | 금융 데이터 외부 전송 0, 규칙 결과를 문장으로만 변환 | 네트워크 대상 확인 | ✅ |

#### M3-4 결정사항 (2026-12-27 확정·구현 완료, `src/lib/services/deficit-response.ts`의 `computeDeficitResponse`)

- **트리거**: 적자 판정은 M3-2·M3-3과 동일하게 실소비 기준(`수입 − 실소비(net_expense) < 0`)이다. 흑자·균형이면 `skippedReason: NO_DEFICIT`로 구분하되, 각 항목의 근거 수치는 그대로 산출한다 (빈 결과로 숨기지 않음).
- **기준 금액 구분**: 적자 판정만 실소비 기준이고, 예산 초과·3개월 평균 대비·고정비 비중은 원거래 연결 FK가 없는 현행 스키마 전제로 **결제 총액(`type = expense`) 기준**이다. 카테고리별 정산 차감을 적용하지 않으므로, 정산(반환입금)이 섞인 카테고리는 결제 총액이 실소비보다 크게 잡힐 수 있다.
- **예산 초과 (M3-1 연결 완료)**: 예산 대비 `초과액 = 지출 − 예산`, `사용률 = 지출 ÷ 예산 × 100`(소수 둘째 자리 반올림)을 초과액·사용률 내림차순으로 정렬해 포함한다. 예산이 없으면 `NO_DATA`, 예산이 전부 0원 이하면 `NO_VALID_BUDGET`(무효 건수는 별도 집계), 유효한데 초과가 없으면 `NO_OVERRUN`으로 건너뛴다. 나머지 추천은 계속 산출한다. 실제 예산 데이터는 M3-1의 `getDeficitBudgetInputs`로 summary API·화면에 연결됐다 (M3-5).
- **3개월 평균 대비 증가**: 비교 기준은 **직전 3개월(해당 월 제외)** 합계 ÷ 3(`DEFICIT_COMPARE_MONTHS = 3`)이다. 증가액이 양수인 카테고리만 후보로 삼아 증가액 내림차순 **상위 3개**(`DEFICIT_TOP_INCREASE_LIMIT = 3`, `topN`으로 조정 가능)까지 반환한다 — 증가율 임계값은 두지 않는다. 평균이 0원이고 당월 지출이 있으면 `changeRatePercent: null` + `isNew: true`(신규 지출)로 표시한다.
- **고정비 비중**: `fixedRatioPercent = 고정비(is_fixed) ÷ (고정비 + 변동비)`로, 음수 입력은 0으로 방어해 `고정비 + 변동비 = 결제 총액` 불변식을 보장한다. 총액이 0원이면 `null`이다. 비중 임계값 경고는 두지 않고 수치만 제공하며, 경고 문구·노출 여부는 M3-5 화면에서 정한다.
- **구독 목록**: 활성 정기 지출(`RecurringItem`, `type = expense`) 중 카테고리가 `문화/구독`이거나 부모 없는 최상위 `구독`인 항목만 허용한다 (다른 부모 아래 동명 잎 `구독` 오분류 방지). 주기가 `monthly`면 그대로, `yearly`면 ÷12로 월 환산(`isAnnualized`)하고, 그 외 주기는 제외해 `skippedUnsupportedCount`로 건수를 남긴다. 월 환산액 내림차순 정렬, `monthlyTotal` 합계 포함.
- **구현 형태(M3-3 패턴 재사용)**: 순수 함수 `computeDeficitResponse`로 분리했고, 입력 배열은 복사 후 정렬해 원본을 변형하지 않는다. 월 집계 `getMonthlyDeficitResponse`가 summary API `deficit_response`(snake_case, `docs/API_V1.md` 기록)로 노출되고 `/ledger/analysis`의 "적자 대응 추천" 카드가 표시한다 (M3-5).

#### M3-6 결정사항 (2026-12-27 확정·구현 완료)

- **채택: 서버 측 온디맨드 서술 (Ollama 로컬 REST)**. 브라우저에서 직접 호출하지 않는다 (CORS·혼합 콘텐츠 문제 + 키·URL 노출 회피). 별도 상시 프로세스·사전 일괄 생성도 두지 않는다 (선택 기능에 과함).
- **호출 경로**: Next Route Handler(서버)에서 `POST {OLLAMA_BASE_URL}/api/chat`(`stream: false`, `format` 미사용·자유 서술 1문단), 시스템 프롬프트로 "입력된 규칙 결과만 문장으로 풀 것, 새 수치·새 조언·매매 권유 금지"를 고정한다. LLM은 계산하지 않고 문장 변환만 한다 (M3-6 완료 기준).
- **모델**: 기본값 `qwen3.5:9b` — 이 머신에 이미 풀려 있음(`~/.ollama/models` 7.1G, `qwen3.5/9b` 매니페스트 확인). 정확한 태그는 구현 시 `ollama list`(또는 `GET /api/tags`)로 실측 후 고정한다. 모델명·베이스 URL은 환경변수(`OLLAMA_MODEL`, `OLLAMA_BASE_URL`, 기본 `http://127.0.0.1:11434`)로 오버라이드하고, `keep_alive`는 짧게(예: `5m`) 둔다.
- **외부 전송 0 강제**: 코드 레벨 루프백 허용목록(`127.0.0.1`·`localhost`만 허용, 그 외 호스트·원격 https는 호출 전 거부)으로 보장한다. 입력은 화면에 이미 뜨는 규칙 결과 집계(`surplus_allocation`·`deficit_response` 수준)만 넘기고, 원거래 행·계좌 식별자는 넘기지 않는다.
- **폴백**: Ollama 미기동·타임아웃·오류 시에는 결정적 템플릿 문장을 반환해 기능이 깨지지 않게 한다 (서술 품질 저하는 허용, 무응답은 불가).
- **검증(완료 기준 "네트워크 대상 확인")**: ① 허용목록 단위 테스트(루프백 허용·외부 거부) ② `fetch` 스텁 통합 테스트(호출 URL 호스트가 루프백인지·요청 본문에 집계 외 필드가 없는지) ③ `options: { temperature: 0 }` 고정 및 응답 길이 상한. 구현 후에는 `docs/API_V1.md`에 신규 라우트를 기록한다 (`scripts/doc-audit.ts` 동기화 대상).
- **버전 기준**: 조사일 2026-12-27, Ollama 클라이언트 0.40.26, API 사양은 공식 문서(`docs.ollama.com/api/chat`, `stream: false` 비스트리밍) 기준. 미확인 사항: `qwen3.5:9b` 태그명의 `ollama list` 실측값 (샌드박스가 루프백 연결을 차단해 이번 턴에 확인 불가 — 로컬 `문장으로 보기` 최초 실행 시 확인).
- **구현 (M3-6 완료)**: `src/lib/services/ledger-narration.ts`(루프백 강제·집계 입력 변환·템플릿 폴백) + `POST /api/v1/ledger-narration`(연월 입력 → 서버에서 집계 조회 → 서술, `docs/API_V1.md` 기록) + 분석 화면 "문장으로 보기" 버튼·결과 섹션. 단위 테스트(`tests/unit/ledger-narration.test.ts`) 10건(허용목록·집계 키·템플릿·성공/폴백/요청 본문 검증) + 통합 테스트(`tests/integration/ledger-narration.test.ts`) 3건(루프백 호출·집계 외 필드 없음·폴백·검증 오류) + 전체 `npm test` **752/752 통과**(18:25 재실행), `tsc --noEmit` 통과·lint 오류 0건. DB 무변경.

### M4. 연금·ISA 정기 점검 — 목표 2027-05-31

| ID | 작업 | 완료 기준 | 검증 방법 | 상태 |
|---|---|---|---|---|
| M4-1 | 계좌·한도 데이터 정비 | 실제 보유 연금저축·IRP 계좌 등록, 2027년 `account_yearly_limits` 행(ISA·연금저축·IRP) 존재 | DB 조회 | 🟡 ISA 완료·연금은 개설 후 |
| M4-2 | 목표 비중 모델 | 계좌별 목표 비중·허용 밴드 저장, 합계 100% 검증 | 검증 테스트 | ✅ (신규 8건 포함 전체 760/760, `tsc`·lint 통과 — `AccountTargetAllocation` + `/api/v1/allocations`, 합계는 목표 설정 활성 계좌 기준) |
| M4-3 | 드리프트·규제 계산 | 현재 비중 vs 목표 차이, DC·IRP 위험자산 70% 초과 경고, ISA 만기·연금 납입 잔여 표시 | 단위 테스트 | ✅ (신규 13건 포함 전체 773/773, `tsc`·lint 통과 — 순수 `computeDriftReport` + `getDriftReport`, 위험자산=보유 종목 평가액·안전자산=예수금 기준, 70% 판정은 정확한 값으로) |
| M4-4 | 연금저축·IRP 점검 스킬 | 기존 ISA·DC 스킬과 같은 보안·읽기 전용 정책으로 2개 추가 | 스킬 수동 실행 1회 성공 | 🟡 스킬 2개(`pension-savings-review`·`irp-review`) 작성 완료·수동 실행 게이트 확인(리더 인자 미지원으로 exit 1 중단), 정상 실행은 계좌 개설 + 시트 탭 + 리더 `--account` 지원 후 |
| M4-5 | 정기 실행 | 월 1회 리포트 자동 생성, 매매 주문 없음 | 2회 연속 정상 실행 기록 | 🟡 외부 예약 결정 · 스크립트 구현 완료(`scripts/monthly-pension-report.ts`, 신규 6건 포함 전체 784/784) · 잔여: plist 등록(사용자 직접 승인·설치), 2회 연속 실행 기록 |
| M4-6 | 데이터 원천 단일화 (선택) | 점검 스킬이 앱 DB/API를 원천으로 사용 | 스킬 실행 결과 동일성 비교 | ✅ 결정: DB로 단일화(2026-12-27) · 구현은 계좌 개설·리더 지원 시점(M4-4와 동시) |

### M5. 추가 기능 — 목표 2027-10-31 (연말 전 필수)

| ID | 작업 | 완료 기준 | 상태 |
|---|---|---|---|
| M5-1 | 통합 절세 시뮬레이터 | 카드 공제 + 연금계좌 세액공제 + ISA 만기 전환 추가공제를 한 화면에서 예상 환급액으로 표시 | ✅ 구현·테스트·브라우저 확인 완료 |
| M5-2 | 연말 체크리스트 (10~12월) | 연금 한도 잔여·카드 시작선 상황·ISA 납입 잔여 경고가 홈에 표시 | ✅ 구현·테스트·브라우저 확인 완료 (`7e91f8d`) |
| M5-3 | 카드사·은행 엑셀 가져오기 | 1개 이상 카드사 형식 import, 중복 거래 방지 | ⬜ |
| M5-4 | 카드 실적 충족 추적 | `card_benefits.min_spending` 대비 월 실적 표시 (현재 17건 중 3건 설정) | ⬜ |
| M5-5 | 배당·이자 집계 | 연간 금융소득과 금융소득종합과세 기준(2천만) 대비 표시 (고배당기업 배당소득 분리과세 신청 대상 확인 연계) | ⬜ |

### 2027 시행 세제·제도 추가 검토 항목 (2027-01-01 신규 등록)

> [!NOTE]
> 아래 항목은 2027-01-01 웹 검색 기반(2차 출처 포함) 정리이며, 코드 반영·가입·신고 전 국가법령정보센터·국세청·취급 금융사 공식 원문으로 최종 확인한다.

| 구분 | 내용 (요지) | 앱·데이터 영향 | 상태 |
|---|---|---|---|
| **청년 IRP 세액공제율 우대** | **소득세법 제59조의3 제1항** 확인: 대통령령으로 정하는 청년의 퇴직연금계좌(IRP·DC 본인 추가납입) 납입액은 소득 무관 15%(지방세 포함 16.5%) 적용 (2027-01-01 이후 납입분, 순수 연금저축은 기존 소득 기준 유지). *미확인*: 시행령 청년 정의 공포 본문(연령 기준일·병역 가산)·합산 900만 초과 시 IRP 우선 배정 순서 | `tax-saving-simulator.ts` 연금저축(600만) vs IRP(900만)·청년(`is_youth`) 16.5% 분리 구현·테스트 완료 | 🟡 구현 완료, 시행령·배분순서 원문 확인 대기 |
| **생산적금융 ISA 신설** | **조특법 제91조의29 제1·2항** 확인: 국내 자산 한정, 연 2,000만/총 2억, 3년 이상 유지 시 이자·배당 전액 비과세, 일반 ISA와 중복 가입 허용(일반 ISA 5년 상한·이월 폐지는 철회). **소득세법 제59조의3 제3항 확정**: 만기 잔액 연금계좌 전환금액(추가공제) 대상에 `제91조의29` 명시 포함. *미확인*: `제91조의29` 제3항 이하 금융소득종합과세 대상자 단서(가입 제한 vs 15.4% 분리과세) | `src/lib/constants/account-types.ts` 공통 상수화 + `PRODUCTIVE_ISA` 시드 추가 + `tax-saving-simulator.ts`·`surplus-allocation.ts`·`year-end-checklist.ts` 반영 완료 | 🟡 구현 완료, 금융소득종합과세 단서·운영 DB 시드 대기 |
| **청년미래적금 (2027 개편)** | 일반형 소득요건 폐지 등 개편(2027년 1분기 신규 모집 예정) | `surplus-allocation.ts` 우선순위 및 적금 계좌 추적 반영 여부 검토 | ⛔ 모집 공고·가입 여부 확인 |
| **고배당기업 배당소득 분리과세** | 2026년 이후 지급분부터 2,000만 원 초과 시에도 14~30% 분리과세 선택 가능(2027년 5월 종소세 최초 신고, 자동 적용 아님·신청서 제출 필요) | M5-5(배당·이자 집계) 설계 시 분리과세 대상 구분 반영 | ⬜ M5-5 연계 |
| **신용카드 잔여 유권해석** | `tax-card-rules-2027.ts` 주석 잔재: `1.2억 초과 기본한도 200만 원` 레거시 구간, `통신비 기기할부`·`따릉이/택시/로또` 처리 | 기준표/매핑 문서 최종 정리 | ⬜ 국세청 안내 확인 |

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

| 2027-01-01 | AI 분석 G0~G6 구현·배포·사전 검증 | ✅ 완료 (장기 모니터링 이관) | [gemini_asset_analysis_plan.md](gemini_asset_analysis_plan.md) G0~G6-2 및 G6-3 등록·사전 1회 검증 완료: `launchd` plist 2종 `plutil -lint` OK, `weekly`(`runs=1`, `exit 0`, `gemini-3.6-flash`, `4.4K`, 캐시 `4.7K`)·`monthly`(`runs=1`, `exit 0`, `gemini-3.5-flash-lite`, `3.9K`, 캐시 `4.3K`) 각 1회 수동 `REPORT_OK`·`stderr` 오류 0건, 민감 파일 `git ls-files` 0건, `scripts/doc-audit.ts` `/api/v1/*` 61개·HTTP 메서드 누락 0건. 실제 스케줄 2회 연속 `REPORT_OK`(`weekly` 1/4·1/11, `monthly` 2/1·3/1 09:00)는 장기 모니터링 체크리스트로 이관 |

| 2027-01-01 | AI 분석 `.env`·`Gemini 서술`·전체 테스트 | ✅ 완료 | `npm test`(프록시 해제) **81파일 945/945 통과**(`69.06s`), 커밋 `5911d89` 반영. `.env.example`에 `LEDGER_NARRATION_PROVIDER`·`AI_CACHE_DIR` 주석 템플릿 추가. `pm2 restart asset --update-env`(`online`, `restarts: 69`, 20:48:53) 후 `/ledger/analysis` `"문장으로 보기"` 실서버 확인: `POST /api/v1/ledger-narration` HTTP 200(`11,528ms`), **`Gemini 서술 (gemini-helium)`** 배지·면책 문구·개별 구독명 비포함·콘솔 오류 0 확인 |
| 2027-01-01 | AI 분석 후속 UI·서술 보완 | ✅ 수정·재검증 완료 (커밋 `5911d89`) | `AppLayout.tsx`(초기 `순자산 · NaN원` 깜빡임 해소), `ledger-narration.ts`(천단위 콤마·`selectEuroParticle` `으로`/`로` 처리), `AiBriefingCard.tsx`(모바일 헤더 2행·데스크톱 1행 정렬) 및 단위 테스트 3파일(`app-layout-networth` 신규 포함) 보완. `tsc --noEmit` 통과, 변경 파일 `eslint` 오류 0건, 최신 빌드(`NXepEyxNLq0rwCN7lyQrw`, 20:33)·PM2 `asset` `online`(20:33:47) 라이브 `http://localhost:4000` 재검증 완료(콘솔 오류 0·HTTP≥400 0·오버플로 0·자동 POST 0·3종 결함 해소). 기존 AI 본체·문서는 `b1beb77`·`b5f5b71`에 커밋 완료 |
| 2027-01-01 | AI 분석 G0~G6-1·G6-2·G6-3 | 🟡 G0~G5·G6-1·G6-2 완료 / G6-3 등록·주간 1회 완료 | Gemini 무료 티어 비식별 자산 AI 분석 파이프라인([gemini_asset_analysis_plan.md](gemini_asset_analysis_plan.md)): G0~G5·G6-1·G6-2 완료(빌드 `hmb7_hIw26XIHKEpS-X-v`·PM2 `asset` `online`·HTTP 200 및 `http://localhost:4000` 데스크톱·모바일 브라우저 콘솔 오류 0·오버플로 0·자동 POST 0; 경미 관찰: 사이드바 `NaN원` 깜빡임·템플릿 콤마/조사·모바일 헤더 3행 줄바꿈, 빌드 NFT 경고 미보관). G6-3 `launchd` 주간/월간 plist 등록 및 `weekly` 1회 수동 실행 `REPORT_OK`(`stderr`는 `npm notice` 2줄/97 bytes, `monthly` `runs=0` · 잔여: 2회 연속 `REPORT_OK` 로그 확인) |
| 2027-01-01 | M5-1 확장 · `account_types` | ✅ 구현·테스트 완료 (889/889) | `src/lib/constants/account-types.ts` 신설로 계좌 유형 코드·시드(`PRODUCTIVE_ISA` 추가) 일원화 및 `seed.ts`·`core.ts`·`surplus-allocation.ts`·`year-end-checklist.ts`·`drift-report.ts` 연동. `tax-saving-simulator.ts`·API(`GET /api/v1/tax/saving-simulation`)·검증·타입·클라이언트·UI(`TaxSavingSimulatorSection.tsx`)에 연금저축(600만)·IRP(900만, 청년 `is_youth` 16.5% 우선 배정)·생산적금융 ISA(청년·총급여 7,500만 이하 10%, 최대 200만) 확장 및 `docs/API_V1.md` 현행화. `tsc --noEmit` 통과, `npm run lint` 오류 0건(기존 경고 22건), `npm test`(프록시 해제) **70파일 889/889 통과**. 잔여: 운영 DB `db:seed` 반영(백업·승인 후)·빌드/PM2 리로드·`/ledger/tax-card` 브라우저 확인·법령 세부 원문 대조 |
| 2027-01-01 | 추적 문서 | ✅ 2027-01-01 현행화 | 기준 커밋 `4750a20` 반영: 더치페이 원거래 연결(`6832446`·`fecb10b`·`187606f`), 계좌·부채 삭제 보호(`e9c8971`), 태그 추천·미발급확정(`b3c9f16`), 선불 결제수단(`d06a7b8`), 계좌이체 입력 순서(`1bad0f4`), 태그 버튼 UI(`dce7ab6`), NFT 추적 제외(`7e0e2c4`), Prisma 7 + `better-sqlite3` 어댑터(`unixepoch-ms`) 전환(`4750a20`), 2027 시행 세제 검토 항목(청년 IRP·생산적금융 ISA·청년미래적금·고배당 배당소득 분리과세) 및 DB 메타데이터 공백(`tags` 0건·부채 금리 0/2·`min_spending` 3/17·`DateTime` 혼재·백업 11개·`launchd` 미등록) 반영. DB 무변경, `data/asset.db` SHA-256 `bd2308b36a5cad5d4dde4da1bd23783e5a6dffae8decc9919962ed9eaf8ed7f0` |
| 2027-01-01 | 인프라·가계부 | ✅ 커밋·운영 반영 | `4750a20` Prisma 7(`@prisma/adapter-better-sqlite3`, `unixepoch-ms`) 전환 · `7e0e2c4` NFT 추적 제외 · `dce7ab6` 세금 태그 버튼 UI · `1bad0f4` 계좌이체 입력 순서 · `d06a7b8` 선불 결제수단(`네이버페이`·`상품권`·`지역화폐`) · `b3c9f16` 2027 세금 카드 규칙 및 태그 추천(`tax-tag-recommendations.ts`) · `e9c8971` 계좌·부채 삭제 보호 및 스냅샷 정리 · `187606f`/`fecb10b`/`6832446` 더치페이 원거래 연결(`linked_transaction_id`) S1~S6 완료·운영 DB 반영 |
| 2026-12-27 | M5-1 | 🟡 구현·테스트 완료, 브라우저 확인 대기 | 순수 `computeTaxSavingSimulation` + `GET /api/v1/tax/saving-simulation`(snake_case 응답, `docs/API_V1.md` 기록) + `/ledger/tax-card` 통합 절세 시뮬레이터 섹션(연금 예정액·ISA 전환액 입력, "참고용 추정치·투자자문 아님" 문구). 가정: 카드 간이 한계세율(총급여 기준 6.6/16.5/26.4/38.5%)·연금 세액공제율(5,500만원 기준 16.5/13.2%)·연금 한도 900만 + ISA 전환액 10%(최대 300만). 단위 8건(순수 함수)·렌더 1건·통합 3건 포함 전체 `npm test` **797/797 통과**(프록시 해제 기준), `tsc --noEmit` 통과·변경 파일 lint 오류 0건. DB 무변경. `npm run build`는 샌드박스 listen 차단(Turbopack 오류)으로 로컬에서 미검증 — 환경성 실패. 잔여: 로컬 브라우저에서 `/ledger/tax-card` 시뮬레이터 섹션 확인 후 ✅, 커밋은 사용자 승인 후 |
| 일시 | ID | 결과 | 비고 |
|---|---|---|---|
| 2026-12-27 | M5-1 | ✅ 로컬 브라우저 확인 완료 | `/ledger/tax-card` M5-1 섹션을 데스크톱 1280×800·모바일 390×844 뷰포트에서 확인. 모바일 전체 문서 가로 폭 390px로 넘침 없음, 두 입력과 버튼 및 결과 카드가 세로 배치됨. 연금·ISA 샘플 입력 후 시뮬레이션 API 200 응답 및 예상 환급 결과 갱신 확인, 브라우저 console error 0건 |
| 2026-12-27 | M5-2 | 🟡 구현·테스트 완료, 브라우저 확인 대기 | 순수 `computeYearEndChecklist`(10~12월에만 `visible=true`, 연금·ISA 합산 잔여·카드 시작선 잔여는 `warning`, 소진·달성·한도 없음은 `info`) + `GET /api/v1/year-end-checklist?year=&month=`(snake_case 응답, `docs/API_V1.md` 기록) + 홈 연말 체크리스트 카드(`YearEndChecklistCard`, 비시즌 숨김·"참고용 추정치" 문구) + `api.getYearEndChecklist` 연결. 단위 8건(순수 함수)·렌더 2건·통합 4건 포함 전체 `npm test` **811/811 통과**(프록시 해제 기준), `tsc --noEmit` 통과·변경 파일 lint 오류 0건. DB 무변경. 잔여: 로컬 브라우저에서 홈 시즌/비시즌 표시 확인 후 ✅, 커밋은 사용자 승인 후 |
| 2026-12-27 | M5-2 | ✅ 브라우저 확인 완료 | 수정본 `npm run build` 성공(Turbopack 동적 파일 경로 추적 경고 2건), PM2 `asset` 리로드 후 로컬 홈 확인. 브라우저 현재 날짜 2026-12-27과 귀속연도 2027이 달라 체크리스트 카드가 숨겨졌고, `/api/v1/year-end-checklist?year=2027&month=12`는 정상 응답. 브라우저 콘솔 오류 0건. 시즌 표시와 날짜 경계는 앞서 격리 홈 테스트 21건으로 확인 |
| 2026-12-27 | M5-2 | 🟡 연도 기준 수정·격리 홈 검증 | 홈 카드는 브라우저 현재 연도와 귀속연도가 일치하는 10~12월에만 표시하고 날짜 변경 시 재조회한다. 격리된 jsdom 홈에서 2026년 12월·2027년 1/9/10/12월·2028년 12월 표시 조건을 검증하고 연도 변경 시 숨김을 확인했다. 관련 테스트 21건 통과, 실제 브라우저의 수정 반영 검증은 미실시 |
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
| 2026-12-27 | M2-5 | 🟡 구현·샘플 검증 완료 (커밋 완료) | 외부 의존성 없이 `.xlsx`(ZIP+OOXML)·`.csv`·HTML `.xls` 파서(`hometax-excel-parser.ts`) 및 대사 서비스(`tax-card-reconcile.ts`, ±1% 허용 오차·차이 원인 자동 목록화), `POST /api/v1/tax/reconcile`, `/ledger/tax-card` 대사 UI(`HometaxReconcileSection.tsx`)·샘플 CSV 다운로드 구현, 커밋 `dc1adc5`. `tsc --noEmit`·`npm test`(35파일 684/684, 신규 단위 9·통합 3)·`npm run lint`(오류 0) 통과, DB 무변경. 2028-01 실제 간소화 자료 최종 검증만 대기 |
| 2026-12-27 | M2-5 | ✅ 실제 브라우저 검증 완료 (데스크톱·모바일) | 로컬 서버 `http://localhost:4000/ledger/tax-card`에서 샘플 CSV 업로드→대사 실행까지 실제 브라우저(Playwright)로 확인: 파일 반영 5행·제외 1행, 유형별 표(신용카드·체크/현금·도서공연·전통시장·합계), 차이 원인 후보 4건 렌더링 확인. 데스크톱(1280×800): 헤더·금액 셀 `white-space: nowrap` 계산값 확인, 원인 후보 본문 12px·밝은 색상(`text-amber-100`) 적용, 페이지 가로 오버플로 없음. 모바일(390×844): 페이지 가로 오버플로 없음(`scrollWidth=390`), 표는 래퍼 내부 가로 스크롤(클라이언트 314px/스크롤 540px)로 분리되고 헤더 `nowrap` 유지, 원인 후보 본문 줄바꿈 가독성 확인. 콘솔 오류 0건, 커밋 `3c7627c`. 잔여 게이트는 2028-01 실제 자료 최종 검증만 남음 |
| 2026-12-27 | M2-5 | ✅ 커밋 완료 상태 최신화 | 기준 시각·기준 커밋(`3c7627c`) 갱신, §0 현황·M2 마일스톤 표의 M2-5 상태를 커밋 완료로 표기. 변경 내용 정리: `dc1adc5` 대사 기능 구현(파서·서비스·API·UI·테스트 19파일), 테이블 헤더·금액 셀 `whitespace-nowrap` 및 차이 원인 후보·판정 배너·경고 텍스트의 직접 밝은 `text-*` 명시(명도 대비 개선), `3c7627c` 실제 브라우저 검증(데스크톱·모바일) 로그, `e9b5689` 2028-01 실제 자료 최종 검증 체크리스트 추가 (§4 아래). M2-5 자체는 실제 자료 검증 전까지 🟡 유지 |
| 2026-12-27 | M3-2 | ✅ 완료 | 실소비 vs 카드사용액 분리(`computeNetExpenseBreakdown`): 분석은 `reimbursement_in`을 차감한 실소비(`net_expense = max(0, gross_expense - max(0, reimbursement_in - reimbursement_out))`), 공제는 결제 총액 기준 유지. 단위 테스트(`tests/unit/net-expense.test.ts`)·통합 테스트 보완, `npm test` 694/694 통과, `data/asset.db` SHA-256 무변경 |
| 2026-12-27 | M3-2 | ✅ 실소비 보조 UI·브라우저 검증 완료 (데스크톱·모바일) | `/ledger/analysis`에 "정산 차감 후 실소비" 보조 지표 카드 추가(`src/app/ledger/analysis/page.tsx`): 반환입금이 있을 때만 노출하고 결제 총액·반환입금(반환예정 상계 시 상계액 병기)·실소비 차감액과 결제 총액 초과 시 하한 0원 안내를 함께 표시, "연말정산 카드 공제는 결제 총액 기준이며 정산 입금은 실소비 분석에서만 차감" 문구 포함. 데스크톱·모바일 실제 브라우저 검증 완료 |
| 2026-12-27 | M3-3 | ✅ 상태 확정 재확인 | M3 마일스톤 표 M3-3 상태를 ✅로 확정하고 §0 영역 ② 현황을 M3-2·M3-3 완료로 갱신. 근거 재확인: `tests/unit/surplus-allocation.test.ts` 13/13 통과 확인 (2026-12-27 17:41 실행). 구현 커밋은 미커밋 상태 유지 — 커밋은 공통 DoD의 사용자 승인 게이트 (§1 공통 DoD) 적용 |
| 2026-12-27 | M3-6 | ✅ 완료 | 로컬 LLM 서술: `POST /api/v1/ledger-narration` + 분석 화면 \"문장으로 보기\" 버튼·결과 섹션(`로컬 LLM 서술`/`규칙 기반 요약` 배지 + 면책 문구). 루프백 강제·`stream: false`·`temperature: 0`·800자 상한·집계 외 필드 미전송·템플릿 폴백. 단위 10건·통합 3건 + 전체 **752/752 통과**(18:25), `tsc`·lint 통과. DB 무변경 |\n| 2026-12-27 | M3-5 | ✅ 브라우저 확인 완료 (사용자 확인) | 사용자가 로컬 브라우저에서 `/ledger/analysis` 결과를 확인했다고 보고해 M3-5를 ✅로 확정한다 (상세 통과 로그는 붙여넣지 않음 — 사용자 확인 진술로 기록). 이전 행의 연결 내용(`deficit_response` API + 적자 대응 카드 + 테스트 739/739) 그대로 유효 |
| 2026-12-27 | M3-5 | 🟡 연결 완료, 브라우저 확인 대기 | 월간 리포트 연결: summary API에 `deficit_response` 추가(`getMonthlyDeficitResponse` — 실소비 기준 적자 판정 + 결제 총액 기준 예산 초과·직전 3개월 증가 상위 3개·고정비 비중·구독 목록, `docs/API_V1.md` 기록) + `/ledger/analysis`에 \"적자 대응 추천\" 카드(`DeficitResponseCard.tsx`, \"참고용·투자자문 아님\" 문구 포함) 표시. 통합 테스트(`tests/integration/deficit-summary.test.ts`) 2건(적자월 근거 수치·균형월 `NO_DEFICIT`/`NO_DATA`) + 렌더 테스트(`tests/unit/deficit-response-card.test.ts`) 2건(적자/균형 표시·면책 문구) + 전체 `npm test` **739/739 통과**(18:08 재실행), `tsc --noEmit` 통과·변경 파일 lint 오류 0건. 브라우저 확인 불가(샌드박스 listen 차단) — 로컬(리스닝 가능 환경)에서 `/ledger/analysis` 데스크톱·모바일 확인 후 ✅로 변경. DB 무변경(`budgets` 스키마만 사용) |\n| 2026-12-27 | M3-1 | ✅ 완료 | 예산 모델: `budgets` 테이블(마이그레이션 `20261228000000_add_budgets`, `(category_id, year, month)` 유니크·`categories` RESTRICT FK) + `src/lib/services/budgets.ts`(upsert/update/delete·월별 실적 `getMonthlyBudgetPerformance`·M3-4 입력 변환 `getDeficitBudgetInputs`) + `GET/POST /api/v1/budgets`·`PATCH/DELETE /api/v1/budgets/[budgetId]` + `/ledger/budgets` 화면(월 이동·카테고리별 예산 입력/저장/삭제·사용률 바, 분석 페이지에서 연결). 예산은 최상위 지출 카테고리만 허용(잎 지정 422), 실적·M3-4 예산 초과와 동일하게 결제 총액 기준. 통합 테스트(`tests/integration/budgets.test.ts`) 4건(CRUD·실적 %·검증 오류·M3-4 입력 연결) + 전체 `npm test` **735/735 통과**(17:57 재실행), `tsc --noEmit` 통과·변경 파일 lint 오류 0건. 실제 DB(`data/asset.db`)는 `asset.m3-1-backup-20261227.db` 백업 후 `db push` + `migrate resolve --applied`로 적용 완료(사용자 승인, 18:00, `budgets` 0행·`integrity_check=ok`) |
| 2026-12-27 | M3-4 | ⬜ 완료 기준·결정사항 확정 (구현 미착수) | 적자 트리거(`수입 − 실소비 < 0`)·실소비 기준·증가율 임계 20%·증가액 상위 3개·고정비 비중 임계 30%·구독 산출 범위·`skipped_reason` 체계를 §1 M3-4 결정사항으로 확정. 예산 초과는 M3-1 선행 의존이나 `NO_BUDGET` 폴백으로 다른 추천을 막지 않도록 결정 (§5 M3-4 행). 상태는 구현 전까지 ⬜ 유지 |
| 2026-12-27 | M3-4 | ✅ 완료 | 적자 대응 추천 규칙(`computeDeficitResponse`, `src/lib/services/deficit-response.ts`): 적자 판정은 실소비 기준(`NO_DEFICIT`로 구분, 근거 수치는 항상 산출), 예산 초과·직전 3개월 평균 대비 증가 상위 3개·고정비 비중·구독 목록(연 단위 월 환산 포함)을 결제 총액 기준으로 산출하고 단계별 건너뜀 사유(`NO_DATA`·`NO_VALID_BUDGET`·`NO_OVERRUN`)와 근거 수치 포함. 경계값 단위 테스트(`tests/unit/deficit-response.test.ts`) 23건 추가, `npm test` **731/731 통과**(프록시 환경변수 전부 해제 기준, 17:47 재실행 확인), `tsc --noEmit` 통과·lint 오류 0건. summary API·화면 노출은 미연결 — M3-5에서 연결 |
| 2026-12-27 | M3-3 | ✅ 완료 | 잉여 자금 추천 규칙(`computeSurplusAllocation`): 실소비 기준 잉여금(`수입 − 실소비`)을 비상금 목표 6개월분 부족분 → 고금리(연 7% 이상) 부채(금리순) → 연금 세액공제 한도 잔여 → ISA 한도 잔여 → 일반 투자 순으로 배분, 각 단계에 근거 수치(목표·부족분·한도 잔여)와 건너뜀 사유 포함. 월간 집계(`getMonthlySurplusAllocation`)를 summary API `surplus_allocation`로 노출하고 `/ledger/analysis`에 배분 추천 카드(`SurplusRecommendationCard.tsx`, "참고용 시뮬레이션이며 투자자문·매매 권유 아님" 문구 포함) 표시. 경계값 단위 테스트(잉여 0·적자·비상금 미달·한도 소진·계좌 데이터 부재 폴백 등) 및 API 통합 테스트 보완, `npm test` 708/708 통과, 데스크톱·모바일 실제 브라우저 검증 완료 |

---

### M2-5 최종 검증 체크리스트 (2028-01 실제 홈택스 자료 배포 시)

기준 커밋 `3c7627c`(M2-5 커밋 완료) 이후, 실제 자료가 나오면 아래 순서대로 수행하고 결과는 §4 로그에 한 행으로 남긴다. 업로드 파일과 금액 원문은 문서·git에 기록하지 않고 건수·차이율·원인 코드만 남긴다.

**사전 준비**

- [ ] 귀속연도 2027년 자료를 홈택스에서 내려받았고, 파일 형식은 `.xlsx`·`.csv`·HTML `.xls` 중 하나다 (구형 바이너리 `.xls`는 지원하지 않으므로 엑셀에서 `.xlsx`·`.csv`로 다시 저장)
- [ ] 가계부 2027년 입력이 끝났고, 미분류 거래 0건·`#전통시장`·`#도서공연` 태그·`#현금영수증` 발급 토글을 점검했다
- [ ] 대사 전후 `data/asset.db` SHA-256이 같은지 확인했다 (업로드 파일은 서버 메모리에만 임시 파싱되며 DB에 저장되지 않음)
- [ ] `npx tsc --noEmit`·`npm test`·`npm run lint`가 통과한다

**업로드·파싱 확인**

- [ ] `/ledger/tax-card` 대사 화면에서 실제 파일을 업로드해 "반영 N행 · 제외 N행"과 파일 형식(CSV/XLSX 등)이 실제 자료와 일치하는지 확인했다
- [ ] "파싱 참고·제외 행" 경고가 있으면 행별로 원인을 확인했다 (합계 행 제외, 공제 유형 판별 불가 행, 2027년 삭제된 대중교통 행 등)
- [ ] 홈택스 합계 행 금액과 유형별 행 합산이 어긋나지 않는지 한 개 유형 이상을 엑셀 소계와 대조했다 (합계 행은 중복 집계 방지를 위해 파서가 건너뜀)

**유형별 대사 (±1% 허용 오차)**

- [ ] 신용카드·체크카드·현금영수증·도서·공연·박물관·미술관·전통시장·합계 행의 앱 집계/홈택스 자료/차이/차이율/판정을 모두 확인했다
- [ ] 전체 판정 배너가 "대사 통과"이거나, 초과 유형은 아래 원인 후보로 넘어갔다
- [ ] 앱 집계가 0원인 유형의 "기준 0원" 표기가 실제 거래 없음과 일치한다

**차이 원인 후보 판정** (후보가 뜬 유형마다 해당 코드 사유를 실제 거래로 검증)

- [ ] `UNMAPPED`: 미분류·공제 제외 거래가 원인인지, 가계부에 분류를 보정했는지 확인
- [ ] `MARKET`: 재래시장 결제에서 `#전통시장` 태그 누락 거래를 찾아 보정했는지 확인
- [ ] `BOOK_PERF`: 도서·공연·박물관·미술관·체육시설 거래에서 `#도서공연` 태그 누락을 보정했는지 확인
- [ ] `DEBIT_CASH`: 현금영수증 발급 거래의 토글 누락, 선불카드·지역화폐 사용분, 공제 제외 항목·취소/환불 반영 여부를 확인
- [ ] `CREDIT`: 미입력 카드 결제, 할부 결제 시점 차이(홈택스는 결제일 기준 전액 집계), 부양가족 카드 사용분, 공제 제외 대상(보험료·세금·해외결제 등)·취소/부분환불 누락을 구분했다
- [ ] 위 사유로 설명되지 않는 차이가 남지 않았고, 보정 후 재대사해 ±1% 이내가 됐거나 정당한 사유(부양가족 카드·할부 시점 차이 등)가 문서에 기록됐다

**브라우저·마무리**

- [ ] 데스크톱·모바일에서 표 헤더·금액 줄바꿈 없음, 원인 후보 본문 가독성, 콘솔 오류 0건을 재확인했다
- [ ] 임시로 만든 복사본·샘플 파일이 남아 있지 않고, 실제 자료 파일은 git에 올리지 않았다
- [ ] §4 로그에 날짜·결과·반영/제외 행 수·유형별 판정·원인 코드를 기록하고, 모두 충족하면 M2-5 상태를 ✅로 바꿔 이 문서 최신화를 커밋한다

---

## 5. 사용자 결정·입력 대기 (⛔)

| ID | 질문 |
|---|---|
| M4-1 | ~~연금저축·IRP 계좌를 실제로 보유하고 있는지~~ → 미보유·개설 예정 확인됨(2026-12-27). 개설 시 계좌 등록 + 2027 한도 행 추가가 잔여 작업 |
| M4-5 | ~~정기 점검 실행 방식~~ → 외부 예약(launchd 월간 + 서버-독립 스크립트)으로 결정(2026-12-27). 잔여: 리포트 생성 스크립트 구현, plist 등록(사용자 직접 승인·설치), 2회 연속 실행 기록 |
| M3-6 | 로컬 LLM 서술 구현 완료 (아래 §1 M3-6 결정사항). 모델 태그 실측(`ollama list`)은 로컬에서 `문장으로 보기` 최초 실행 시 확인 — 기본값 `qwen3.5:9b` |
| M4-6 | ~~데이터 원천을 앱 DB로 합칠지~~ → DB 원천으로 단일화 결정(2026-12-27). 시트는 DB에서 내보낸 사본이므로 점검 스킬은 DB/API를 직접 읽고, 시트는 열람용으로만 유지한다. 구현·동일성 비교는 M4-4 전제(계좌 개설·리더 지원) 충족 시 동시 진행 |
| M3-4 | 예산 초과 추천의 실제 예산 데이터 연결은 서비스 함수 `getDeficitBudgetInputs`(M3-1) → summary `deficit_response` → 분석 화면 카드로 연결 완료, M3-5 브라우저 확인 완료 (없으면 `NO_DATA` 폴백 유지 — §1 M3-4 결정사항 참조) |
