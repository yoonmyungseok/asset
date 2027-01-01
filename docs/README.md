# 설계 문서 (생활·자산 통합 앱)

개인용 **자산·가계부**와 **건강(체중·러닝·식단)** 을 하나의 Next.js 앱으로 운영한다. 이 디렉터리는 통합 이후의 **현재 구조**를 설명한다.

## 읽는 순서

| 문서 | 유형 | 내용 |
|------|------|------|
| [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) | 현행 | 목적, 스택, 화면·API 요약 |
| [ARCHITECTURE.md](ARCHITECTURE.md) | 현행 | 두 도메인 레이어, 공유 DB·레이아웃 |
| [DIRECTORY_STRUCTURE.md](DIRECTORY_STRUCTURE.md) | 현행 | 저장소 트리 |
| [DATA_FLOW.md](DATA_FLOW.md) | 현행 | 대표 요청 흐름 |
| [DATABASE.md](DATABASE.md) | 현행 | Prisma 모델·마이그레이션·시드 |
| [API.md](API.md) | 현행 | HTTP API 개요 (자산 vs 건강) |
| [API_V1.md](API_V1.md) | 현행 | 자산·가계부 `/api/v1/*` 상세 |
| [API_CARE.md](API_CARE.md) | 현행 | 건강 `/api/*` 상세 |
| [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md) | 현행 | 설치, 스크립트, 검증, AI 작업 |
| [DECISIONS.md](DECISIONS.md) | 현행 | 주요 설계 결정 |
| [TAX_DEDUCTION_MAPPING_DRAFT.md](TAX_DEDUCTION_MAPPING_DRAFT.md) | 현행 | 가계부 카테고리 → 연말정산 공제 유형 매핑표 (M2-1 확정 반영) |
| [2027_tracking_plan.md](2027_tracking_plan.md) | 추적 | 2027 마일스톤(M1~M5) 진행 추적 계획·로그 |
| [m2_2_m2_3_design.md](m2_2_m2_3_design.md) | 아카이브 | M2-2(자녀 수별 기본한도)·M2-3(현금영수증 플래그) 구현 설계안 (반영 완료) |
| [dutch_pay_linked_transaction_design.md](dutch_pay_linked_transaction_design.md) | 설계안 | 더치페이 원거래 연결(`linked_transaction_id`) 설계안 (미구현 초안) |
| [gemini_asset_analysis_plan.md](gemini_asset_analysis_plan.md) | 추적 | Gemini API(무료 티어) 비식별 자산 AI 분석 자동화 구현 계획·체크리스트 (G0~G6) |

## 아카이브 (역사)

| 경로 | 유형 | 내용 |
|------|------|------|
| [MIGRATION.md](MIGRATION.md) | 아카이브 | FastAPI+Vite → Next.js **자산 앱** 전환 체크리스트 |
| `migration-api-samples/` | 아카이브 | 전환 시 API 응답 샘플 JSON |
| `migration-baseline-tests.txt` | 아카이브 | 전환 전 pytest baseline |

레거시 **self-care** 단독 앱 DB 이관은 [DEVELOPMENT_GUIDE.md](DEVELOPMENT_GUIDE.md#레거시-self-care-db)를 본다.

## 에이전트

| 경로 | 유형 | 내용 |
|------|------|------|
| [`.cursor/rules/`](../.cursor/rules/) | 에이전트 | 도메인 경계·코딩 규칙 |
| [`AGENTS.md`](../AGENTS.md) | 에이전트 | 진입점·문서 맵 |
| [`README.md`](../README.md) | 사용자 | 설치·경로 요약 |
