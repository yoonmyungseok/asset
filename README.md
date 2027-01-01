# 생활·자산 관리

자산·가계부·투자와 체중·러닝·식단을 한곳에서 관리하는 개인용 로컬 웹 앱입니다. Next.js가 화면과 API를 함께 제공하며, 자산과 건강 데이터는 SQLite 데이터베이스를 공유합니다.

## 주요 기능

- 대시보드: 순자산, 자산 비중, 현금흐름, 투자 성과와 건강 요약 조회
- 자산·가계부: 계좌와 보유 자산, 투자 거래, 수입·지출, 카드와 부채 관리
- 건강: 체중과 러닝 기록, 식단과 영양 목표 관리. 선택적으로 러닝 기록을 Google Sheets에 동기화

## 기술 스택

Next.js 16(App Router), React 19, TypeScript, Tailwind CSS 4, Prisma 7(`@prisma/adapter-better-sqlite3`), SQLite, Zod, Recharts, Vitest를 사용합니다. 자산 금액 연산에는 decimal.js와 Prisma Decimal을 사용합니다.

## 시작하기

Node.js 22 이상(`better-sqlite3` v13 기준; Prisma 7 최소 20.19+)과 npm 10 이상이 필요합니다.

```bash
npm install
cp .env.example .env
npm run db:migrate
npm run db:seed
npm run dev
```

브라우저에서 [http://localhost:4000](http://localhost:4000)에 접속합니다. `npm install`의 `postinstall` 과정에서 `src/generated/prisma`에 Prisma 클라이언트가 생성되며, Prisma 7부터 `db:migrate` 이후 시드는 자동 실행되지 않으므로 필요할 때 `npm run db:seed`를 직접 실행합니다.

**기존 데이터가 있다면** `.env`의 데이터베이스 경로를 확인하고 백업한 뒤 마이그레이션이나 시드를 실행하세요. 시드는 기본 설정뿐 아니라 건강 예시 기록도 추가할 수 있습니다. 기존 데이터를 가져오는 작업은 [데이터베이스 문서](docs/DATABASE.md)와 [개발 가이드](docs/DEVELOPMENT_GUIDE.md)를 먼저 확인하세요.

## 환경 설정

`.env.example`을 복사한 `.env`에서 필요한 값을 설정합니다. 실제 자격 증명은 저장소에 올리지 마세요.

| 변수 | 용도 |
| --- | --- |
| `DATABASE_URL` | SQLite 경로. 예제는 `file:./data/asset.db`이며 앱의 상대 경로는 프로젝트 루트 기준입니다. |
| `PORT` | 예제값은 4000입니다. 제공된 `dev`와 `start` 스크립트는 `-p 4000`을 직접 지정합니다. |
| `GOOGLE_APPLICATION_CREDENTIALS` 또는 `GOOGLE_SERVICE_ACCOUNT_EMAIL`과 `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`, 또는 `GOOGLE_SERVICE_ACCOUNT_JSON` | 선택 사항인 Google Sheets 서비스 계정 설정. 시트 설정은 `/settings/health`에서 관리합니다. |
| `AI_PROVIDER`, `GEMINI_API_KEY`, `GEMINI_MODELS`, `AI_REDACT_NAMES` | 선택 사항인 비식별 AI 자산 분석 설정 (무료 티어 6모델 체인, 금지 실명 차단어). |
| `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | 로컬 Ollama 서술/폴백 설정 (기본 `http://127.0.0.1:11434`, `qwen3.5:9b`, 루프백 강제). |

## 명령어

| 명령어 | 설명 |
| --- | --- |
| `npm run dev` | 개발 서버 실행 (포트 4000) |
| `npm run build` | Prisma 클라이언트 생성 후 프로덕션 빌드 |
| `npm start` | 빌드된 프로덕션 서버 실행 (포트 4000) |
| `npm test` | Vitest 테스트 1회 실행 |
| `npm run test:watch` | 테스트 감시 모드 실행 |
| `npm run lint` | ESLint 검사 |
| `npm run db:migrate` | Prisma 개발 마이그레이션 실행 (시드는 별도 실행) |
| `npm run db:seed` | `prisma.config.ts` 기준 기본 데이터와 건강 시드 입력 |
| `npm run db:studio` | Prisma Studio 실행 |
| `npm run report:pension` | 월간 연금·ISA 리포트 생성 (`logs/pension-report-YYYY-MM.md`, `--month YYYY-MM`·`--dry-run` 지원) |
| `npm run report:ai` | 비식별 AI 자산 분석 리포트 생성 (`logs/ai-asset-report-*.md`, `--type monthly\|weekly\|portfolio\|tax`, `--dry-run`, `--force` 지원) |

## PM2로 실행하기

PM2가 설치되어 있고 초기 데이터베이스 설정을 마친 상태에서 프로젝트 루트에서 프로덕션 빌드 후 실행합니다.

```bash
npm run build
pm2 start npm --name asset -- start
```

브라우저에서 [http://localhost:4000](http://localhost:4000)에 접속합니다. 코드를 변경한 뒤에는 다시 빌드하고 프로세스를 재시작합니다.

```bash
npm run build
pm2 restart asset
```

```bash
pm2 status        # 실행 상태 확인
pm2 logs asset    # 로그 확인
pm2 stop asset    # 중지
pm2 delete asset  # PM2 목록에서 제거
```

## 화면과 API

| 영역 | 주요 화면 | API |
| --- | --- | --- |
| 대시보드 | `/` | 자산 `/api/v1/dashboard/*`, 건강 `/api/dashboard` |
| 자산·가계부 | `/ledger`, `/ledger/analysis`, `/ledger/tax-card`, `/investment`, `/cards` | `/api/v1/*` — [상세 문서](docs/API_V1.md) |
| 건강 | `/weight`, `/running`, `/diet`, `/settings/health` | `/api/weight`, `/api/running`, `/api/diet` 등 — [상세 문서](docs/API_CARE.md) |

## 프로젝트 구조

| 경로 | 역할 |
| --- | --- |
| `src/app/` | 화면과 API 라우트 |
| `src/components/` | 공통 UI 및 건강·대시보드 컴포넌트 |
| `src/lib/services/`, `src/lib/api/` | 자산 서비스와 API 클라이언트 |
| `src/lib/ai/` | 비식별 AI 분석 파이프라인, 다단계 폴백, 캐시, 카드 혜택 초안 파서 |
| `src/lib/care/` | 건강 서비스, 계산 및 Google Sheets 연동 |
| `src/generated/prisma/` | Prisma 7 생성 클라이언트 (Git·ESLint 제외, `prisma generate`로 재생성) |
| `prisma.config.ts` | Prisma 7 CLI 설정 (스키마, 마이그레이션·시드, `DATABASE_URL`) |
| `prisma/` | 공유 스키마, 마이그레이션과 시드 |
| `scripts/` | Prisma 실행과 데이터 이관 등 보조 스크립트 |
| `tests/`, `src/**/*.test.ts` | Vitest 테스트 |
| `docs/` | 설계와 개발 문서 |

## 더 알아보기

- [문서 안내와 읽는 순서](docs/README.md)
- [프로젝트 개요](docs/PROJECT_OVERVIEW.md)와 [아키텍처](docs/ARCHITECTURE.md)
- [데이터베이스](docs/DATABASE.md)와 [데이터 흐름](docs/DATA_FLOW.md)
- [개발 가이드](docs/DEVELOPMENT_GUIDE.md)와 [API 개요](docs/API.md)
