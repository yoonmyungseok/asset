# 디렉터리 구조

저장소 루트 `asset/` 기준 (주요 경로).

```text
asset/
├── .cursor/rules/              # Agent 규칙 (자산·건강 분리)
├── data/                       # SQLite (기본 asset.db)
├── docs/                       # 설계 문서 (본 디렉터리)
├── prisma.config.ts            # Prisma 7 CLI 설정 (schema, migrations/seed, datasource URL)
├── prisma/
│   ├── schema.prisma           # 자산 + 건강 모델 (provider = "prisma-client")
│   ├── migrations/
│   └── seed.ts                 # 자산 시드 + runCareSeed()
├── scripts/
│   ├── run-prisma.ts           # DATABASE_URL 정규화, db CLI
│   ├── migrate-db.ts           # 레거시 자산 DB
│   ├── migrate-self-care-db.ts # self-care → 통합 DB
│   ├── ai-asset-report.ts      # 통합 AI 자산 분석 리포트 CLI (monthly/weekly/portfolio/tax)
│   ├── parse-card-benefits.ts  # 공개 카드 혜택 텍스트 → 초안 JSON CLI (DB 무변경)
│   ├── monthly-pension-report.ts # 월간 연금·ISA 리포트 생성
│   ├── doc-audit.ts            # API route·page 목록 (문서 동기화 점검)
│   └── restart-launch.ps1      # dev 서버 재시작 (Windows)
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── v1/             # 자산 API
│   │   │   ├── dashboard/      # 건강 대시보드
│   │   │   ├── weight/, running/, diet/, settings/
│   │   │   └── integrations/google-sheets/
│   │   ├── page.tsx            # 통합 홈
│   │   ├── cards/              # 보유 카드·혜택
│   │   ├── ledger/             # page, analysis/, tax-card/
│   │   ├── investment/         # page, accounts/[id]/
│   │   ├── weight/, running/, running-settings/
│   │   ├── diet/, food-settings/
│   │   └── settings/[[...slug]]/
│   ├── components/
│   │   ├── dashboard/          # AiBriefingCard, SavingsGoalCard, YearEndChecklistCard 등
│   │   ├── layout/             # AppLayout, AppInitializer
│   │   └── care/               # 건강 UI
│   │       ├── ui/             # Button, Modal, Toast, …
│   │       ├── charts/
│   │       ├── CareDashboardSection.tsx
│   │       └── HealthSettingsPanel.tsx
│   ├── generated/
│   │   └── prisma/             # Prisma 7 생성 클라이언트 (Git·ESLint 제외, prisma generate로 재생성)
│   ├── lib/
│   │   ├── db.ts               # createPrismaClient() (PrismaBetterSqlite3, unixepoch-ms) + 싱글톤
│   │   ├── database-path.ts
│   │   ├── decimal.ts, api-error.ts, service-error.ts
│   │   ├── ai/                 # 비식별 AI 분석(sanitize, builder, gemini, provider, cache, schema, parser)
│   │   ├── api/                # client.ts, route-utils, serializers
│   │   ├── services/           # 자산 도메인 서비스 (*.ts)
│   │   ├── validations/        # 자산 Zod
│   │   ├── external/           # market-data
│   │   ├── data/               # institutions (정적 목록), tax-card-rules-2027 (2027 기준표)
│   │   ├── utils/              # format, ledger, account-*
│   │   └── care/
│   │       ├── services/
│   │       ├── calculations/
│   │       ├── format/
│   │       ├── validations/
│   │       ├── integrations/google-sheets/
│   │       ├── seed.ts, utils.ts, constants.ts
│   │       └── **/__tests__/   # 건강 단위 테스트
│   └── instrumentation.ts
├── tests/
│   ├── setup.ts, helpers/
│   ├── integration/            # api.test.ts
│   └── unit/                   # 자산 단위 테스트
├── vitest.config.ts
├── .env.example
├── AGENTS.md
├── README.md
├── restart.bat
└── package.json
```

## 무시·로컬 only

- `.env`, `data/*.db`, `data/ai-cache/`, `logs/`, Google 서비스 계정 JSON — 커밋 금지
- `.next/`, `node_modules/`, `src/generated/prisma/`

## 레거시 저장소

- `self-care/` (별도 git): 이전 단독 건강 앱. 통합 코드는 `src/lib/care`에만 유지한다.
