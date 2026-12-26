# 검증 메모

이 문서는 **현재 구현 상태의 검증 범위**를 기록합니다.  
비즈니스 흐름, 상태, 권한, 엔티티의 최종 기준은 `docs/domain/business-logic-draft.md`, `docs/domain/core-entity-definition.md`를 우선합니다.

## 현재 기본 검증 기준

- `npm run check:quick`
- `npm run test`
- `npm run money:check`

설명:

- `npm run check:quick`는 Prettier, 문서의 `npm run` 명령 정합성 검사, 문서의 Web/API 표면 정합성 검사, 금액 raw 연산 가드, lint, typecheck를 함께 확인합니다.
- 현재 문서 정합성 검사는 `npm run docs:check`로도 단독 실행할 수 있습니다.
- `npm run money:check`는 `apps/api/src`, `apps/web/src`, `packages/contracts/src`에서 money package 밖의 금액 필드 `Number(...)`, raw `+/-`, `+=/-=` 유입을 보수적으로 막습니다.
- `npm run docs:check:npm-run`는 `README.md`, `CONTRIBUTING.md`, `ENVIRONMENT_SETUP.md`, `docs/**/*.md`의 `npm run` 표기를 루트/워크스페이스 스크립트와 대조합니다.
- `npm run docs:check:surface`는 `docs/API.md`, `docs/CURRENT_CAPABILITIES.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/VALIDATION_NOTES.md`의 Web/API 표면이 실제 `apps/web/app` 라우트와 controller 기반 Swagger 표면과 맞는지 확인합니다.

## 금액 정합성 검증 기준

- HTTP 계약의 금액은 `MoneyWon` 의미의 `number`이며, KRW 원 단위 safe integer만 허용합니다.
- Prisma 금액 컬럼은 `Decimal(19,0)`로 저장하고 mapper 경계에서 `Prisma.Decimal -> MoneyWon(number)`로 변환합니다.
- `HALF_UP` 반올림과 배분 잔차 보정은 `@personal-erp/money`의 `decimal.js` 기반 helper로 고정합니다.
- 금액 합계, 차감, 배분, 업로드 파싱 회귀는 `apps/api/test/unit/shared/money-won.test.ts`와 API/Web 요청 테스트에서 확인합니다.

## 대표 심화 검증

- `npm run test:e2e:build:browser`
- `npm run test:e2e:smoke:build:browser`
- `npm run test:e2e`
- `npm run test:prisma`
- `npm run audit:runtime:full`

설명:

- `npm run test:e2e:build:browser`는 웹을 빌드한 뒤 Playwright 브라우저 테스트를 모두 실행합니다. CI와 로컬의 `e2e-smoke` 작업이 이 명령을 사용합니다.
- `npm run test:e2e:smoke:build:browser`는 빠른 확인을 위해 같은 빌드 방식으로 `@smoke`가 붙은 시나리오만 실행합니다.
- 이 명령은 로그인/세션 복원/운영 체크리스트/현재 작업 기준 대체 응답까지 포함한 브라우저 빌드 스모크를 다시 확인합니다.
- `npm run test:e2e:smoke:build`는 브라우저 없는 in-process `Next.js` production 빌드/start 경로와 health 라우트 기준 최소 HTTP 스모크를 별도로 확인할 때 사용합니다.
- `npm run test:e2e`는 기준 데이터 CRUD, 반복 규칙 CRUD까지 포함한 전체 브라우저 대표 흐름 검증입니다.
- `npm run test:prisma`는 기본 루프와 분리된 실DB Prisma/HTTP 통합 검증이며, Docker 기반 disposable MySQL을 띄운 뒤 `prisma generate -> prisma migrate deploy -> minimal fixture seed -> UUID 범위 fixture/test -> teardown`을 한 명령으로 수행합니다. 저장소 경계와 인증, 월 운영 흐름, 재마감과 이월, 확정과 수정이 겹치는 경우, 양방향 이체와 초기 잔액, 다른 사용자를 보존하는 데모 초기화, 마지막 활성 소유자 보호, 두 사업장 격리, 상환 재처리와 보고서 대조를 포함한 13건을 검증합니다.
- `npm run audit:runtime:full`은 allowlist 적용 없이 현재 런타임 advisory 전체를 다시 확인할 때 사용하는 follow-up 명령입니다.
- 현재 기본 `npm run test`에서는 Prisma 통합 테스트가 안내 문구와 함께 skip됩니다.

## 2026-12-26 전수 재점검

[ERP 전수점검 보고서](./ERP_REVIEW_2026-12-26.md)에 업무별 결과와 도입 조건을 정리했습니다. 아래 수치는 같은 날 1차 점검에 이어 추가 개선을 반영한 결과입니다. 두 차례의 테스트 수는 중복되므로 합산하지 않습니다.

- 기준 커밋 `a0da8a980711`의 작업본을 격리된 경로에 복사하고 Node.js 22.24.0과 npm 10.9.11을 사용했습니다. 저장소의 모든 파일 작업에 UTF-8을 사용하며, 인계와 후속 점검에도 같은 규칙을 적용합니다.
- `check:quick` 통과를 확인했습니다. Markdown 64개에서 명령 참조 352개를 검사했고, 웹 경로 61개와 API 작업 137개를 문서와 대조했습니다. 승격 모듈 11개의 구조, 원 단위 금액 연산, 서식, ESLint와 타입 검사도 통과했습니다.
- `npm run test`에서 루트 1건, Web 58건, API 425건이 통과했습니다. 기본 실행에서 건너뛴 DB 테스트 13건은 `npm run test:prisma`에서 임시 MySQL 8.4에 마이그레이션 34개를 적용한 뒤 전부 통과했습니다. 두 실행을 합쳐 497건이며 브라우저 검증은 별도입니다.
- `npm run build`와 운영용 Docker 이미지 3개를 빌드했습니다. `npm run ci:local:e2e-smoke`에서 모의 API를 사용한 Playwright 25건이 통과했습니다. 모바일 목록과 필터 선택, 업로드·확정, 권한·메뉴 조회 실패, 세션 복원, 화면 이동 후 잔액 갱신을 포함합니다.
- 별도 Compose 프로젝트에서 실제 API와 MySQL에 연결했습니다. Chromium에서 로그인하고 API로 시험 거래를 만든 뒤 64개 화면 경로를 방문했습니다. 동적 경로에는 시험 장부의 실제 ID를 넣었습니다. 계정 설정에서 프로필로 이동하는 정상 리디렉션 외에 예기치 않은 전환이나 페이지 오류가 없었습니다. 문서 검사 대상 61개 경로에 공개 홈, 로그인, 설정 진입점을 더한 범위입니다. 각 화면의 모든 수정 작업을 반복한 검사는 아닙니다.
- CSV 업로드에서 지출을 수집해 확정하고 월 마감과 4종 재무제표 생성, 이월을 실행했습니다. 1,000,000원에서 84,000원을 지출한 뒤 마감 자산, 다음 달 기초 현금·순자산, 대시보드 현금이 모두 916,000원이었습니다.
- 두 사업장 간 거래·일정·메모·CSV를 분리하고 마지막 소유자 보호와 권한 거부를 확인했습니다. 상환 확정·반전·재확정을 같은 달과 이월 후 다음 달에서 확인했습니다. 5월 마감 스냅샷을 보존하고 6월에 반전과 재확정을 마친 결과 6월 마감 자산 1,900,000원, 부채 410,000원, 6월 손익 0원이었습니다.
- 운영 의존성 감사 `npm run audit:runtime`과 `npm run audit:runtime:full`에서 알려진 취약점은 0건이고 예외 목록은 비어 있습니다. 실제 운영·개발 장부와 공개 배포 환경은 변경하지 않았습니다.
- `npm run ci:local:docker`에서 Semgrep은 파일 875개에 규칙 269개를 적용해 발견 사항 0건, Gitleaks는 노출 탐지 0건이었습니다. Semgrep에서 패턴 제외 2개, 크기 제한 1개, 무시 규칙 19개가 집계됐습니다. 로컬 환경 파일과 Git 이력은 해당 사본 검사 범위에서 제외했습니다.

## 2026-12-26 1차 점검 이력

- `a0da8a980711` 기준 작업본에서 의존성과 잠금 파일을 갱신하고 `npm run audit:runtime`을 다시 실행했습니다. 운영 의존성 취약점은 0건, [감사 예외](../security/runtime-audit-allowlist.json)는 0건입니다.
- Node.js 22.24.0과 npm 10.9.11 환경에서 잠금 파일로 다시 설치한 뒤 `npm run check:quick`, `npm run build`, `npm run test`가 통과했습니다. 루트 명령 인수 전달 1건, Web 45건, API 379건을 검증했습니다.
- 기본 실행에서 건너뛴 9건은 별도 MySQL 8.0.42에서 `npm run test:prisma`로 전부 통과했습니다. 위 기본 테스트와 합쳐 434건입니다. 운영 DB와 기존 개발 DB는 변경하지 않았습니다.
- 기초 2,000,000원에서 지출 84,000원을 반전하고 95,000원을 126,000원으로 정정한 뒤 재마감한 결과 자산은 1,874,000원, 당기손익은 −126,000원이었습니다. 이월한 원전표의 다른 월 전액 대체 요청은 409로 거절됐고 이후 월 역분개는 허용됐습니다.
- 확정 도중 84,000원을 92,000원으로 수정하면 첫 확정이 409로 종료됩니다. 재시도한 뒤 거래와 전표 양쪽이 모두 92,000원이었습니다. 잘못된 일괄 확정 목록은 400으로 종료되고 전표는 생성되지 않았습니다.
- 빌드한 웹에서 모의 API를 사용하는 Playwright 전체 22건이 통과했습니다. CI의 `e2e-smoke` 작업도 `npm run test:e2e:build:browser`로 전체 시나리오를 검사하도록 변경했습니다. 이 중 대표 시나리오 8건은 `npm run test:e2e:smoke:build:browser`로도 확인했습니다. 계좌를 지정하지 않은 배치, 필터와 선택 범위, 일괄 등록 중 단건 작업, 이체 등록·수정, 단건 확정 직후 대시보드 갱신을 확인했습니다.
- 별도 브라우저 점검에서는 세션 복원에 테스트 로그인 결과를 사용하고 거래 요청을 실제 API와 임시 MySQL에 연결했습니다. 100,000원 계좌에서 10,000원을 이체한 뒤 확정하고 마감했습니다. 계좌별 잔액은 90,000원과 10,000원이고 총자산은 1,100,000원으로 유지됐습니다.
- Docker 발행 태그 조건, Compose 설정, 운영 의존성만 설치한 환경의 모듈 경로를 확인했습니다. Docker 엔진을 사용할 수 없어 이미지 빌드·실행과 Docker 기반 Semgrep·Gitleaks는 검증하지 못했습니다. 기존 장부의 영향 범위는 별도 사본에서 확인해야 합니다.
- 저장소의 모든 파일 작업은 UTF-8로 처리합니다. 후속 점검과 인계에도 이 규칙을 유지합니다.
- 아래 날짜별 기록의 취약점 수와 만료일은 당시 검사 결과입니다.

## 2026-06-22 점검

이번 최종 점검의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- `qs` 런타임 advisory 후속 조치:
  - `package.json` root `overrides`에 `qs@6.15.2`를 고정했습니다.
  - `package-lock.json`의 `node_modules/qs`가 `6.15.0 -> 6.15.2`로 갱신되었습니다.
  - `npm run audit:runtime`의 runtime advisory 총합은 `9 -> 8`로 줄었습니다.
- `npm run check:quick`: 통과
  - Prettier, 문서 명령/표면 정합성, 승격 API 모듈 구조, 금액 raw 연산 가드, lint, typecheck 확인
  - Markdown `npm run` 참조 322개, Web routes 61개, API operations 136개 확인
- `npm run test`: 통과
  - Web 테스트 37개, pass 37
  - API 테스트 365개, pass 359, skipped 6
  - skipped 6개는 Docker 기반 `npm run test:prisma` 전용 실제 DB 통합 테스트입니다.
- `npm run build`: 통과
  - `@personal-erp/money` build, API Prisma client 생성/Nest build, Web Next.js production build 확인
  - Web app route 63개 생성
- `npm run audit:runtime`: 통과
  - high gate passed, `critical 0`, `high 5`, `total 8`
  - 남은 high 5건은 `@nestjs/platform-express -> multer <2.2.0` 경로로 `security/runtime-audit-allowlist.json`에 `2026-07-19` 만료로 추적합니다.
  - npm의 자동 fix 제안은 Nest major downgrade 경로라 적용하지 않습니다.
- `npm run test:e2e:smoke --workspace @personal-erp/web`: 통과
  - Playwright dev-server smoke 8개 pass
  - 운영월 lifecycle, 로그인/세션 복원, 전표 조정, 운영 체크리스트, workspace fallback, import collect, plan/dashboard/forecast, financial statements/carry-forward 흐름 확인
- `npm run test:e2e:smoke:build:browser`: 로컬 환경 제약으로 미완료
  - 현재 PATH의 Node는 `v24.11.1`이고, 저장소 `.nvmrc`는 `22`입니다.
  - `build:e2e:smoke`의 Next in-process build 래퍼가 Windows 로컬 Node 24에서 종료 코드 `3221226505`로 중단됩니다.
  - 표준 `npm run build`와 dev-server Playwright smoke는 통과했으므로 앱 빌드/대표 브라우저 흐름 자체는 확인됐지만, CI와 동일한 production-start browser smoke는 Node 22 정식 런타임에서 재확인해야 합니다.
- `npm run test:prisma`, `npm run ci:local:semgrep`, `npm run ci:local:gitleaks`: 로컬 Docker 부재로 미실행
  - `docker` CLI가 PATH에 없어 `spawnSync docker ENOENT` / Docker required 메시지로 중단되었습니다.
  - CI 또는 Docker가 설치된 로컬 환경에서 재확인해야 합니다.
- 텍스트 기반 secret 패턴 점검:
  - Docker 기반 Gitleaks는 실행하지 못했지만, 저장소 텍스트에서 주요 secret/key/token 패턴을 점검했습니다.
  - 발견 항목은 env 예시, 문서 placeholder, 테스트 token/password, 로컬 폐기용 DB 예시 중심이며 실제 운영 secret으로 보이는 값은 발견하지 않았습니다.

## 2026-06-19 런타임 Audit 후속 조치

이번 보완 작업의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- GitHub Actions `audit-runtime`에서 `@nestjs/platform-express -> multer@2.1.1` 경로의 high advisory가 새로 감지되었습니다.
- 2026-06-19 기준 npm registry의 최신 `@nestjs/platform-express@11.1.27`도 `multer@2.1.1`을 직접 고정하고 있어, Nest 패키지 업데이트만으로는 `multer@2.2.0`으로 올릴 수 없습니다.
- `npm audit fix --dry-run`은 이 high advisory를 닫기 위해 Nest 7 계열로 내리는 `--force` 경로를 제안하므로 적용하지 않습니다.
- 실제 multipart 진입점인 `POST /import-batches/files`는 파일 1개, 일반 field 8개, 전체 part 10개, field size 1KB, field nesting depth 1로 제한했습니다.
- `security/runtime-audit-allowlist.json`에는 해당 high finding 5개를 `2026-07-19` 만료로 등록했습니다. 만료 전 Nest upstream이 `multer@2.2.0` 이상으로 갱신되면 allowlist를 제거합니다.

## 2026-06-16 구조 재정리/문서 최신화 점검

이번 문서 점검의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- `npm run docs:check`: 통과
  - Markdown 62개 파일의 `npm run` 명령 참조 302개 확인
  - Web 라우트 61개, API operation 136개, `docs/API.md` 라우트 맵 61개와 operation 136개 확인
  - `docs/CURRENT_CAPABILITIES.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/VALIDATION_NOTES.md`의 Web/API 표면 정합성 확인
- `npm run test --workspace @personal-erp/web`: 통과, 테스트 37, pass 37
- `npm run test --workspace @personal-erp/api`: 통과, 테스트 365, pass 359, skipped 6
- `npm run audit:runtime`: 통과, high 0, critical 0, total 5, allowlist 0
- `npm audit --omit=dev --workspace @personal-erp/api --workspace @personal-erp/web --json`: moderate 5, high 0, critical 0
  - 현재 moderate advisory는 `@nestjs/swagger -> js-yaml`, `next -> postcss`, `qs` 경로입니다.
  - `next` fix 제안은 `9.3.3`으로 낮추는 semver-major downgrade라 적용하지 않습니다.
- 수동 대조:
  - API 테스트는 `unit`, `request-api`, `integration/prisma`, `architecture`, `support` 구조 기준으로 정리되어 있습니다.
  - Web feature는 파일 4개 이상 feature만 `api`, `pages`, `components`, `hooks`, `model` 역할 폴더를 사용합니다.
  - API 비승격 모듈은 엄격한 헥사고날 구조 대신 `services`, `repositories`, `readers`, `mappers`, `projections`, `model` 역할 폴더만 얕게 사용합니다.
  - `docs/ERROR_HANDLING_AND_LOGGING.md`, `docs/ASVS_L2_BASELINE_MATRIX.md`의 구현 근거 파일 경로를 현재 코드 위치로 보정했습니다.

## 2026-05-07 공개 배포/문서 최신화 점검

이번 문서 점검의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- `npm run docs:check`: 통과
  - Markdown 60개 파일의 `npm run` 명령 참조 302개 확인
  - Web 라우트 61개, API operation 136개, `docs/API.md` 라우트 맵 61개와 operation 136개 확인
  - `docs/CURRENT_CAPABILITIES.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/VALIDATION_NOTES.md`의 Web/API 표면 정합성 확인
- `npm run format:check -- --end-of-line auto`: 통과
- 수동 대조:
  - 현재 공개 배포 도메인 `https://personalerp.theworkpc.com`, `/api` path 분리, Web `3100` / API `4100` 기준을 README, 운영 체크리스트, Docker 문서, 서버 runbook에 다시 반영
  - 공개 홈의 실제 운영 화면 스크린샷, 데모/GitHub CTA, 한글 검색어, 활용 사례, FAQ, JSON-LD 구조화 데이터 기준을 현재 기능 문서와 포트폴리오 문서에 반영
  - `robots.txt`, `sitemap.xml`, `google827b2fac60b63022.html`, Google Search Console 제출/확인 흐름을 배포 후 스모크 체크에 추가
  - `docs/PROJECT_PLAN.md`의 남은 중기 우선순위에서 이미 완료된 HTTPS 공개 배포 리허설 표현을 제거하고, 공개 배포 기준 health/HSTS/sitemap/Search Console 운영 증적 유지로 보정
- 추가 검증:
  - 이번 문서 최신화 직전 공개 홈 SEO 보강 변경은 `npm.cmd run typecheck --workspace @personal-erp/web`, `npm.cmd run test --workspace @personal-erp/web`, `npm.cmd run build --workspace @personal-erp/web`, `npm.cmd run test:e2e --workspace @personal-erp/web -- auth-public-style-stability.spec.ts` 통과 상태입니다.

## 2026-05-03 문서 정합성 점검

이번 문서 점검의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- `npm run docs:check`: 통과
  - Markdown 59개 파일의 `npm run` 명령 참조 300개 확인
  - Web 라우트 61개, API operation 136개, `docs/API.md` 라우트 맵 61개 확인
  - `docs/CURRENT_CAPABILITIES.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/VALIDATION_NOTES.md`의 Web/API 표면 정합성 확인
- 수동 대조:
  - `docs/` 전체 Markdown 제목 구조와 완료 문서 인덱스를 확인
  - `apps/web/app` 라우트, `apps/api/src/modules/*Controller`, `packages/contracts/src` 계약 파일을 현재 구현 표면 기준으로 대조
  - Markdown 상대 링크를 UTF-8 읽기 기준으로 점검했고 깨진 내부 링크는 발견하지 않음
- 정리:
  - `docs/PROJECT_PLAN.md`의 완료 작업 장기 목록을 압축하고, 세부 이력은 `docs/completed/README.md`와 `docs/VALIDATION_NOTES.md`를 우선하도록 정리
  - `docs/README.md`, `docs/domain/README.md`에 현재 기준 문서와 설계/이력 문서의 우선순위를 명시
  - ASVS 실행계획이 P0-P5 완료 후 운영 증적 관리 문서임을 명시
  - 도메인 문서의 SaaS 확장 모델 중 아직 구현되지 않은 `TenantSubscription`, `SupportAccessGrant` 성격을 현재 MVP 범위와 분리
  - 완료 전 작업 지시문이 남아 있던 `ASVS_L2_EXECUTION_PLAN.md`를 완료 단계 요약과 남은 운영 항목 중심으로 압축
  - `PORTFOLIO_ARCHITECTURE_GUIDE.md`, `ENVIRONMENT_SETUP.md`, `CURRENT_CAPABILITIES.md`, `ACCOUNTING_MODEL_BOUNDARY.md`의 도입부 반복 문구를 제거

## 2026-05-01 문서 최신화 점검

이번 문서 점검의 파일 조회와 수정은 UTF-8 기준으로 수행했습니다.

- `npm run docs:check`: 통과
  - Markdown 58개 파일의 `npm run` 명령 참조 308개 확인
  - Web 라우트 61개, API operation 136개, `docs/API.md` 라우트 맵 61개 확인
  - `docs/CURRENT_CAPABILITIES.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/VALIDATION_NOTES.md`의 Web/API 표면 정합성 확인
- 수동 대조:
  - `apps/api/src/config/api-env.ts`, `env-examples/api.env.example`, `env-examples/deploy.compose.env.example` 기준으로 운영 체크리스트 env 목록을 보정
  - `docker-compose.prod.yml`, `Dockerfile`, `build-docker-images.bat` 기준으로 Docker 배포 문서의 현재 저장소 경로와 태그 예시를 보정
  - `docs/completed/` 실제 보관 파일 목록과 완료 문서 인덱스를 대조해 누락 항목을 추가
  - ASVS ADR의 작성 당시 표현과 현재 구현 상태가 충돌하지 않도록 현재 판정 우선 문서를 명시
  - `CONTRIBUTING.md`와 `pull_request_template.md`의 구조 규칙, 문서 갱신 대상, 검증 체크리스트를 현재 문서 체계에 맞게 보정
  - Web 공통 오류 진단 정보와 모바일 `DataTableCard` 페이지네이션 기준을 `README.md`, `docs/API.md`, `docs/CURRENT_CAPABILITIES.md`, `docs/DEVELOPMENT_GUIDE.md`, `docs/DESIGN_SYSTEM.md`, `docs/ERROR_HANDLING_AND_LOGGING.md`, `docs/OPERATIONS_CHECKLIST.md`, `docs/PROJECT_PLAN.md`에 반영
- 추가 포맷 확인:
  - `npm run format:check -- --end-of-line auto`: 통과

## 2026-05-02 보완사항 반영 점검

이번 보완 작업의 파일 조회, 생성, 수정은 UTF-8 기준으로 수행했습니다.

- 업로드 배치 일괄 등록의 만료 잠금 리컨실러를 추가해 `PENDING/RUNNING` Job이 오래된 lock 뒤에 남는 경우 자동으로 `FAILED/PARTIAL/SUCCEEDED` 종결 상태로 정리되게 했습니다.
- 비밀번호 재설정 만료시간을 `PASSWORD_RESET_TTL`로 분리했고, 미설정 시 `EMAIL_VERIFICATION_TTL`을 따릅니다. 메일 문구도 실제 TTL에서 계산한 문구를 사용합니다.
- 인증 rate limit은 여전히 프로세스 메모리 adapter지만, 만료 bucket sweep과 최대 bucket cap을 추가했고 운영 체크리스트에 reverse proxy/WAF/API gateway rate limit 병행 원칙을 명시했습니다.
- Dependabot 예약 업데이트 설정은 만들지 않습니다. GitHub가 주기적으로 업데이트 PR용 브랜치를 만들지 않게 하고, 의존성 점검은 `npm run audit:runtime`, `npm run audit:runtime:full`, 필요 시 수동 업데이트로 관리합니다.
- 당시 `npm run audit:runtime`은 high/critical gate 기준 통과했지만, `npm run audit:runtime:full`에는 Next/PostCSS 경유 moderate advisory가 남았습니다. `npm audit fix --force`는 Next를 오래된 major로 낮추는 위험한 제안이므로 적용하지 않고 upstream compatible patch를 추적합니다.

## 2026-04-30 ASVS L2 보강 검증

이번 ASVS 보강 작업의 파일 읽기, 생성, 수정은 UTF-8 기준으로 수행했습니다.

- `npm run docs:check`: 통과
- `npm run test:security:api`: 통과, 테스트 315, pass 309, skipped 6
- `npm run test:web`: 통과, 테스트 31, pass 31
- `npm run audit:runtime`: 통과, high 0, critical 0, total 3, allowlist 0
- `npm run build`: 통과
- 변경 파일 대상 `npx prettier --check ...`: 통과

비고:

- API 테스트 중 `Opening balance snapshot create failed` Nest error log는 rollback 경계를 검증하는 기존 의도적 실패 fixture에서 발생하며, 테스트 exit code는 0입니다.
- Docker 기반 `semgrep-ce`, `gitleaks` 로컬 재현은 이번 턴에서 실행하지 않았고, CI 보안 잡 결과를 기본 증적으로 봅니다.

## CI 게이트

- `validate`
  `npm run check:quick`와 `npm run test`를 조합해 포맷, 문서 명령 정합성, 문서 Web/API 표면 정합성, lint, typecheck, 기본 테스트를 확인합니다.
- `e2e-smoke`
  `npm run test:e2e:build:browser`로 프로덕션 빌드에서 전체 브라우저 시나리오를 확인합니다.

- `security-regression`
  `npm run test:security:api`로 인증/세션, 브라우저/API 경계 회귀를 CI에서 다시 확인합니다.
- `prisma-integration`
  `npm run test:prisma`로 disposable MySQL을 부팅하고 마이그레이션과 실제 MySQL 경계 시나리오를 수행합니다. 더 이상 GitHub secret 부재를 성공 skip으로 처리하지 않습니다.
- `audit-runtime`
  `npm run audit:runtime`으로 실제 배포 대상인 `api`, `web` 워크스페이스의 런타임 의존성을 점검하고, 현재 CI 게이트는 `high` 임계값 기준으로 실패를 판정합니다. 예외가 필요하면 `security/runtime-audit-allowlist.json`에 만료일과 사유를 남기며, 만료되었거나 더 이상 필요 없는 entry는 gate가 바로 실패합니다.
- `semgrep-ce`
  Semgrep CE 정적 분석을 수행합니다.
- `gitleaks`
  저장소 전체 secret 노출 여부를 점검합니다.

설명:

- 로컬 기본 검증은 `check:quick`와 테스트가 맡고, CI는 여기에 품질/보안 게이트를 추가해 회귀를 막습니다.
- 2026-04-22 기준 GitHub CI 첫 통과 증적과 required check 연결, Docker 환경의 `npm run test:prisma`, GitHub `prisma-integration` 통과는 확인 완료된 상태로 봅니다.
- Windows에서 `core.autocrlf=true` checkout을 쓰면 `check:quick`의 Prettier 단계가 EOL 차이로 과검출될 수 있으므로, CI와 같은 LF 기준 확인이 필요할 때는 `npm run format:check -- --end-of-line auto`를 함께 봅니다.
- `npm run audit:runtime`은 네트워크가 필요한 명령이라 로컬보다 CI 결과를 기본 증적으로 봅니다. 다만 현재 게이트 로직은 `security/runtime-audit-allowlist.json`의 만료/불필요 entry도 함께 검사합니다.
- `semgrep-ce`, `gitleaks`는 로컬에서 동일하게 재현하려면 Docker가 필요합니다.
- `semgrep-ce`는 빌드 산출물, 테스트 산출물, 마이그레이션, 운영 보조 script만 제외하고 애플리케이션 코드는 스캔 대상으로 둡니다.
- 따라서 Web의 공통 인증 fetch 경계인 `apps/web/src/shared/api/fetch-json.ts`도 Semgrep 제외 대상이 아닙니다.

## 현재 테스트 범위

### API

- 인증 로그인 성공/실패
- 회원가입 `POST /auth/register`, 이메일 인증 `POST /auth/verify-email`, 인증 메일 재발송 `POST /auth/resend-verification`, 초대 수락 `POST /auth/accept-invitation`
  회원가입 성공 시 refresh cookie를 발급하지 않는지, 필수 약관/개인정보 동의 누락 차단, 인증 전 로그인 차단, 인증 완료 후 워크스페이스/원장/OWNER membership 초기화, 중복 이메일 일반화 응답, 잘못된/만료/소비된 토큰, 재발송 토큰 교체, 초대 수락 후 membership 활성화, register/verify/resend rate limit, allowlist 밖 origin 차단을 검증
- 인증 세션 생성/회전/로그아웃
- 보호 라우트의 `401`
- `GET /auth/me`
- `GET /auth/workspaces`, `POST /auth/current-workspace`
  초대 등으로 여러 사업장 멤버십이 있는 사용자가 접근 가능한 사업장 목록을 확인하고, 현재 세션의 사업장/장부 기준을 명시적으로 전환하며, 전환 후 `GET /auth/me`가 선택 사업장을 반환하는지 검증
- `GET /auth/account-security`, `PATCH /auth/account-profile`, `POST /auth/change-password`, `DELETE /auth/sessions/:sessionId`
  현재 사용자 프로필/세션/최근 이벤트 조회, 이름 수정, 비밀번호 변경, 다른 활성 세션 종료를 검증
- `GET /settings/workspace`, `PATCH /settings/workspace`
  현재 워크스페이스/원장 설정 조회와 Owner/Manager 수정, Viewer 거부를 검증
- 관리자 `GET /admin/members`, `POST /admin/members/invitations`, `PATCH /admin/members/:membershipId/role`, `GET /admin/audit-events`
  현재 워크스페이스 멤버 목록, 초대 메일 발송, 역할 변경, 마지막 활성 Owner 보호, 권한 거부 감사 이벤트, 감사 로그 조회를 검증
- 관리자 `GET /admin/policy`
  현재 워크스페이스의 Owner/Manager가 권한 정책 요약을 조회할 수 있는지 검증
- 전체 관리자 `GET /admin/users`, `GET /admin/users/:userId`, `PATCH /admin/users/:userId/status`, `POST /admin/users/:userId/revoke-sessions`, `PATCH /admin/users/:userId/system-admin`, `PATCH /admin/users/:userId/email-verification`
  사용자 상세 조회, 계정 잠금/해제, 전체 세션 만료, 마지막 전체 관리자 보호, 이메일 인증 보정, 권한 거부를 검증
- 전체 관리자 `GET /admin/tenants`, `GET /admin/tenants/:tenantId`, `PATCH /admin/tenants/:tenantId/status`
  사업장 상세 조회, 상태 변경, 기본 장부/멤버 요약과 권한 거부를 검증
- 전체 관리자 `GET /admin/support-context`, `POST /admin/support-context`, `DELETE /admin/support-context`
  지원 문맥 설정/해제, 세션 기준 현재 워크스페이스 반영, 일반 사용자 접근 차단을 검증
- 전체 관리자 `GET /admin/operations/status`, `GET /admin/security-threats`
  운영 상태 요약, 최근 실패/거부 감사 이벤트, 최근 보안 위협 로그 조회와 권한 거부를 검증
- `GET /funding-accounts`, `GET /categories`, `GET /account-subjects`, `GET /ledger-transaction-types`, `GET /insurance-policies`, `GET /liabilities`, `GET /liabilities/overview`, `GET /vehicles`, `GET /vehicles/operating-summary`
  현재 워크스페이스/원장 기준 활성 참조 데이터와 운영 보조 자산 데이터만 반환하는지 검증
- `GET /insurance-policies?includeInactive=true`, `POST /insurance-policies`, `PATCH /insurance-policies/:id`
  Owner/Manager 전용 보험 계약 생성, 수정, 비활성화/재활성화와 워크스페이스 범위 접근통제를 검증
- `POST /liabilities`, `PATCH /liabilities/:id`, `POST /liabilities/:id/archive`, `GET /liabilities/:id/repayments`, `POST /liabilities/:id/repayments`, `PATCH /liabilities/:id/repayments/:repaymentId`, `POST /liabilities/:id/repayments/:repaymentId/generate-plan-item`
  Owner/Manager/Editor 부채 계약·상환 일정 관리, 현재 운영월 계획 항목/수집 거래 생성, 상환 확정 시 원금/이자 분리 전표 경계를 검증
- `POST /vehicles`, `PATCH /vehicles/:id`
  Owner/Manager 전용 차량 기본 정보 생성, 수정과 워크스페이스 범위 접근통제를 검증
- `GET /vehicles/fuel-logs`, `POST /vehicles/:id/fuel-logs`, `PATCH /vehicles/:vehicleId/fuel-logs/:fuelLogId`
  Owner/Manager 전용 차량 연료 이력 생성, 수정, 선택적 수집거래 생성, 차량 연결 수집거래의 직접 수정 차단, 전표 확정 후 차량 기록 수정 차단, 워크스페이스 범위 접근통제를 검증
- `GET /vehicles/maintenance-logs`, `POST /vehicles/:id/maintenance-logs`, `PATCH /vehicles/:vehicleId/maintenance-logs/:maintenanceLogId`
  Owner/Manager 전용 차량 정비 이력 생성, 수정, 선택적 수집거래 생성, 워크스페이스 범위 접근통제를 검증
- `GET /reference-data/readiness`
  현재 워크스페이스 기준 기준 데이터 readiness, ownership 구분, 부족 항목 요약을 검증
- `POST /funding-accounts`, `POST /funding-accounts/:id/bootstrap`, `PATCH /funding-accounts/:id`, `DELETE /funding-accounts/:id`
  Owner/Manager 전용 자금수단 생성, 신규 은행/카드 `bootstrapStatus=PENDING`, 기초금액 입력 기반 기초전표 발행과 초기화 완료, 금액 없는 완료 전환, 이름 변경, 비활성화/재활성화, 비활성 자금수단 종료, 미사용 자금수단 삭제, 거래내역이 있는 자금수단 삭제 차단과 워크스페이스 범위 접근통제를 검증
- `POST /categories`, `PATCH /categories/:id`
  Owner/Manager 전용 카테고리 생성, 이름 변경, 비활성화/재활성화와 워크스페이스 범위 접근통제를 검증
- `GET /accounting-periods`, `GET /accounting-periods/current`, `POST /accounting-periods`, `POST /accounting-periods/:id/close`, `POST /accounting-periods/:id/reopen`
  최신 진행월 중심 기간 open/close/reopen, snapshot 생성/정리, 차기 이월 이후 reopen 차단, role 기반 접근통제를 검증
- `GET /collected-transactions`, `POST /collected-transactions`, `POST /collected-transactions/:id/confirm`
  DTO validation, 현재 워크스페이스 접근 범위 내 참조 검증, 생성/확정 응답 shape와 전표 연계를 검증
- `POST /collected-transactions/:id/confirm`
  운영 기간 `nextJournalEntrySequence` 기반 전표 번호 할당과 transaction boundary 안 재검증을 검증
- `GET /journal-entries`, `POST /journal-entries/:id/reverse`, `POST /journal-entries/:id/correct`
  최근 전표 조회, reverse/correct 조정 흐름, period-local 전표 번호 sequence, role 기반 접근통제를 검증
- `POST /recurring-rules`
  DTO validation, 현재 워크스페이스 접근 범위 내 계정/카테고리 검증, 생성 응답 shape
- 계획 항목 생성 정책과 service/view 조합
- 계획 항목 view에 매칭 수집 거래 제목/상태와 전표 번호가 함께 실리는지 검증
- 거래/반복규칙 use-case 생성 로직
- `GET /import-batches`, `GET /import-batches/:id`, `POST /import-batches`, `POST /import-batches/files`, `POST /import-batches/:id/rows/:rowId/collect-preview`, `POST /import-batches/:id/rows/:rowId/collect`
  UTF-8 텍스트 업로드 파싱, IM뱅크 PDF multipart 업로드, row collect preview, 운영월 자동 생성 사유 표시, duplicate fingerprint 처리, 자동 계획 매칭/카테고리 보완 설명, role 기반 접근통제를 검증
- `POST /import-batches/files`
  IM뱅크 PDF 업로드의 활성 계좌/카드 연결 필수 조건, PDF magic bytes/확장자/content-type/10MB 제한, 텍스트 레이어 없는 스캔 PDF 명시 차단, 원본 PDF 미저장과 행 단위 payload 저장을 검증
- `POST /import-batches/:id/rows/:rowId/collect`
  최신 진행월 범위 수집, 운영 중 임의 과거월/신규 운영월 생성 차단, 신규 계좌/카드 초기화 자동 운영월 생성과 완료 전환, 신규 계좌/카드 초기화의 회계 이력 가드, 반복 수집 거래 흡수 claim, 이미 다른 업로드 행과 연결된 대상의 `409 Conflict`, 같은 업로드 행 재수집 방지를 검증
- `POST /import-batches/:id/rows/collect`, `GET /import-batches/:id/collection-jobs/active`, `GET /import-batches/:id/collection-jobs/:jobId`, `POST /import-batches/:id/collection-jobs/:jobId/cancel`
  선택 행 또는 등록 가능 행 전체의 일괄 등록 Job 생성, 입출금 방향 기반 수입/지출/취소 유형 추론, 거래유형별 카테고리/메모 적용, 운영월 자동 생성 사유별 결과 메시지, 진행률/행별 결과 조회, 일괄 등록 Job 중단 요청, 같은 워크스페이스 내 동시 일괄 등록 잠금과 단건 등록 충돌 보호를 검증
- 계획 항목 generate use case
  최신 진행월 밖 생성 차단, `periodId + recurringRuleId + plannedDate` DB unique 경합을 `skip`으로 해석하고 `createdCount/skippedExistingCount`가 실제 commit 결과와 맞는지 검증하며, 운영월 부채 상환 예정도 계획 항목과 전표 준비 수집 거래로 연결되는지 확인
- `POST /financial-statements/generate`, `GET /financial-statements`
  잠금 기간 공식 snapshot 생성/조회와 비교 view 조합을 검증
- `POST /carry-forwards/generate`, `GET /carry-forwards`
  closing snapshot 기반 opening balance snapshot 전용 차기 이월 생성과 조회, `createdJournalEntryId=null` 정책과 별도 `CARRY_FORWARD` 전표 미생성을 검증
- `OperationalAuditPublisher`
  외부 감사 sink 실패가 워크스페이스 감사 이벤트/기간 상태 이력/업로드 Job/전표 조정 발행 경계에서 핵심 회계 트랜잭션을 깨지 않도록 비동기 실패 흡수를 검증
- 대시보드 요약 계산
- 예측 잔액 계산
- `GET /health`, `GET /health/ready`
- `x-request-id` 헤더 전달
- 허용된 origin에 대한 CORS/security header 적용
- 인증/민감 응답의 `Cache-Control: no-store`
- allowlist 밖 origin의 cookie-auth 요청 차단(`403 Origin not allowed`)
- 로그인 실패, refresh 재사용, bearer 누락, scope 거부, readiness 실패에 대한 보안 이벤트 로그 기록
- `test:prisma`
  실제 MySQL 기준으로 현재 워크스페이스 접근 범위 확인, collected transaction repository boundary, 실제 API를 통한 `register -> verify-email -> login -> auth/me`, 기간/업로드/수집/전표/보고/재오픈/차기 이월 보호 대표 시나리오를 함께 검증
- `GET /collected-transactions`
  현재 구현 기준 current 워크스페이스 범위만 반환하는지, 내부 접근 제어 필드를 노출하지 않는지 검증
- `GET /recurring-rules`
  현재 구현 기준 current 워크스페이스 범위만 반환하는지, 내부 접근 제어 필드를 노출하지 않는지 검증
- `GET /dashboard/summary`
  다른 워크스페이스/원장 데이터가 집계에 섞이지 않고 raw read model을 노출하지 않는지 검증
- `GET /funding-account-status/summary`
  현재 구현 기준 선택 기간/자금수단 범위에서 수집 거래 기준과 확정 전표 기준의 자금수단별 수입, 지출, 이체, 잔액 현황을 반환하는 read model입니다. 전용 요청 단위 회귀 테스트로 기간과 자금수단 필터, current 워크스페이스 범위, 거래 목록, 경고 메시지, 자금수단별 합계가 함께 검증됩니다.
- `GET /forecast/monthly`
  현재 구현 기준 현재 워크스페이스 집계만 사용하고 month query를 그대로 반영하는지 검증
- `GET /operations/summary`, `GET /operations/checklist`, `GET /operations/exceptions`, `GET /operations/month-end`, `GET /operations/import-status`, `GET /operations/system-status`, `GET /operations/alerts`, `GET/POST /operations/exports`, `GET/POST /operations/notes`
  운영 허브 read model, checklist/예외/마감/업로드 현황, 시스템 상태/알림, 수동 UTF-8 CSV 반출, 운영 메모 저장과 감사 로그 기록을 검증

### Web

- env 파싱
- 데모 대체 응답 활성화/비활성화 정책
- 보호 요청의 Bearer 토큰 주입
- `401` 응답 시 세션 정리 정책
- mutation 요청의 JSON body 직렬화
- 회원가입/이메일 인증/인증 메일 재발송 auth API helper의 요청 path와 body 직렬화
- `/accept-invitation`, `/admin`, `/admin/users`, `/admin/tenants`, `/admin/support-context`, `/admin/security-threats`, `/admin/operations`, `/admin/members`, `/admin/logs`, `/admin/policy` 관리자/초대/권한 정책 라우트와 admin API helper의 보호 요청 path, Bearer token, mutation body 직렬화
- `/settings/workspace`, `/settings/account/profile`, `/settings/account/password`, `/settings/account/sessions`, `/settings/account/events` 설정 라우트와 워크스페이스/account API helper의 보호 요청 path, Bearer token, mutation body 직렬화
- `/operations`, `/operations/checklist`, `/operations/exceptions`, `/operations/month-end`, `/operations/imports`, `/operations/status`, `/operations/alerts`, `/operations/exports`, `/operations/notes` 운영 지원 라우트와 operations API helper의 보호 요청 path, Bearer token, mutation body 직렬화
- 요청 실패 메시지 안내
  공통 `fetch-json` 경계에서 네트워크 실패, 인증 만료, 개발자식 API 문구, 권한 정책 문구, validator 배열 메시지를 사용자용 문구로 변환하고 `errorCode`, HTTP 상태, 요청 경로, `requestId`, `technicalMessage`, 원본 응답 본문을 개발자 진단 정보로 보존하는지 검증
- 브라우저에서 `/transactions` 보호 라우트(Collected Transactions 화면) 리다이렉트
- 브라우저 기준 로그인 후 세션 복원
- 실제 브라우저 상호작용으로 거래 Quick Add 성공 및 목록 갱신
- `/transactions` 진입 시 기준 데이터 readiness API가 함께 조회되어도 브라우저 스모크가 계속 통과하는지 검증
- 실제 브라우저 상호작용으로 `/reference-data`에서 자금수단 생성, 수정, 비활성화/재활성화, 비활성 자금수단 종료, 미사용 자금수단 삭제와 카테고리 생성/수정/비활성화/재활성화가 동작하는지 검증
- 실제 브라우저 상호작용으로 `/recurring`에서 반복 규칙 생성, 수정, 삭제와 목록 반영이 동작하는지 검증
- 실제 브라우저 상호작용으로 `/insurances`에서 보험 계약 생성, 수정, 비활성화와 목록 반영이 동작하는지 검증
- 실제 브라우저 상호작용으로 `/vehicles`에서 차량 생성, 수정, 연료 이력 생성/수정, 정비 이력 생성/수정과 목록 반영이 동작하는지 검증
- API 요청 테스트로 차량 연료/정비 저장 시 선택적 수집거래가 생성되는지, 차량에서 생성된 연결 수집거래가 거래 화면 직접 수정/삭제 경로에서 차단되는지, 미확정 연결 수집거래가 차량 로그 삭제와 함께 정리되는지, 전표 확정 이후 차량 기록 수정/삭제가 차단되는지 검증
- 실제 브라우저 상호작용으로 `/plan-items/generate`에서 현재 월 계획 항목과 연결 반복성 수집 거래를 생성하고, `/plan-items`에서 상태를 확인하며 `dashboard`/`funding-account-status`/`forecast` 반영, `/financial-statements` 생성, `/carry-forwards` 생성과 차기 이월 basis note 반영이 동작하는지 검증
- 실제 브라우저 상호작용으로 `/imports` 업로드 배치에서 행을 기존 계획 기반 수집 거래에 흡수/매칭하거나 새 수집 거래로 등록한 뒤 `/transactions`에서 전표 확정을 실행하고 `/journal-entries`에서 생성 전표를 여는 월 운영 cross-feature 흐름을 검증
- API 요청 테스트로 IM뱅크 PDF 업로드와 업로드 배치 일괄 등록 Job/진행률/동시 작업 잠금 경계를 검증하고, Web 단위에서는 일괄 등록 버튼/진행률 표시와 API helper path를 함께 확인
- 루트 `ci:local:*` 스크립트와 `docs/DEVELOPMENT_GUIDE.md` 매핑표로 GitHub Actions 주요 job을 로컬에서 다시 따를 수 있는 진입점을 제공
- `npm run test:e2e:smoke:build:browser`로 로그인/세션 복원, 운영 체크리스트 핵심 CTA, 현재 작업 기준 대체 응답 같은 브라우저 빌드 스모크를 루트 래퍼 경로로 검증
- `npm run test:e2e:smoke:build`는 브라우저 없는 in-process production 빌드/start 경로와 health 라우트 기준 최소 HTTP 스모크가 필요할 때 별도로 검증
- CI의 `e2e-smoke` job은 개발 서버가 아니라 빌드 결과물 기준 브라우저 스모크를 실행
- 실제 브라우저 상호작용으로 `dashboard`, `funding-account-status`, `reference-data`, `periods`, `insurances`, `vehicles`, `recurring`, `plan-items`, `imports`, `transactions`, `journal-entries`, `financial-statements`, `carry-forwards`, `forecast`, `settings`, `admin`, `operations`의 대표 운영 체크리스트 empty state, readiness 경고, 대체 응답 CTA가 유지되는지 검증
- 기준 데이터 CRUD, 반복 규칙 CRUD, 보험 계약 CRUD, 차량 기본 정보 CRUD 브라우저 검증은 현재 `npm run test:e2e` 전체 브라우저 회귀 범위에 남기고, CI 스모크에서는 제외합니다.

## 현재 남아 있는 공백

- 간결 헤더와 `도메인 가이드` 노출, 페이지 전환 시 도움말 문맥 정리 동작은 현재 전용 자동 테스트가 없음
- 모바일 카드 목록의 5/10/20개 페이지네이션은 공통 `DataTableCard` 단위 타입체크/린트/웹 테스트로 보호되며, 전용 브라우저 E2E는 아직 없음
- `/funding-account-status`의 기준 토글, 자금수단 필터, 차트/거래 테이블 상호작용은 현재 전용 브라우저 E2E가 없음
- 루트 `/` 공개 홍보 메인의 비로그인 CTA와 인증 사용자 `/dashboard` 이동은 현재 전용 자동 테스트가 없음
- Docker가 없는 개발 PC에서는 `test:prisma`, `semgrep-ce`, `gitleaks`를 로컬에서 CI와 동일하게 재현하기 어려움
- Windows `core.autocrlf=true` checkout에서는 `npm run check:quick`의 Prettier 단계가 CI(Ubuntu LF 기준)와 다르게 보일 수 있음

## 최근 닫힌 공백

- 차량 연료/정비 이력 분리, `GET /vehicles/operating-summary` projection 추가, 차량 `Vehicle` 물리 필드/응답/계약에서 `monthlyExpenseWon` 제거, 차량 연료/정비 이력의 선택적 수집거래 연동과 확정 후 수정 차단, 레거시 `Transaction` 물리 제거와 active reference guard, 메인 월 운영 루프의 `reference-data -> accounting-periods -> insurance/vehicles -> recurring-rules -> plan-items -> collected-transactions/imports -> journal-entries -> financial-statements -> carry-forwards -> forecast` 브라우저 시나리오, `imports -> collected-transactions -> journal-entries` cross-feature 브라우저 시나리오, Next.js ESLint plugin explicit registration까지는 반영됨
- 이전에 저장소 안 우선순위로 선별했던 작업은 모두 닫혔음
- `.github/workflows/ci.yml`의 `prisma-integration` job은 disposable MySQL 기반 `npm run test:prisma`로 고정되었으며, Docker 환경 로컬 실행과 GitHub 워크플로 통과 확인까지 완료됨
- `npm run audit:runtime`은 `high` 이상을 차단합니다. 최신 검사 결과는 상단의 날짜별 기록과 [감사 예외 목록](../security/runtime-audit-allowlist.json)을 확인합니다.

## 2026-04-22 CI/Prisma 증적 확인

- GitHub CI 첫 통과 증적과 required check 연결은 저장소 운영 화면 기준으로 확인 완료된 상태입니다.
- Docker가 있는 환경에서 `npm run test:prisma` 실행 확인을 완료했습니다.
- GitHub `prisma-integration` 워크플로도 disposable MySQL 기반 경로로 통과 확인을 완료했습니다.
- 따라서 CI required check 연결과 Prisma 통합 검증 첫 통과는 더 이상 미완료 공백으로 보지 않고, CI 구성 변경 시 재확인하는 유지보수 항목으로 관리합니다.

## 2026-04-05 런타임 Audit 후속 조치 이력

- 실행: `npm run audit:runtime:full`과 동등한 런타임 `npm audit --omit=dev --workspace @personal-erp/api --workspace @personal-erp/web --json`
- 결과: `critical 0`, `high 4`
- 분류:
  - `@nestjs/config@4.0.3 -> lodash@4.17.23`
  - `@nestjs/swagger@11.2.6 -> lodash@4.17.23`
  - `@nestjs/swagger@11.2.6 -> path-to-regexp@8.3.0`
  - `express -> router@2.2.0 -> path-to-regexp@8.3.0`
- 같은 날 npm registry 기준 최신 배포 버전도 `@nestjs/config 4.0.3`, `@nestjs/swagger 11.2.6`이며, 패키지 내부 의존성이 각각 `lodash 4.17.23`, `path-to-regexp 8.3.0`으로 고정돼 있어 로컬 비파괴 업그레이드 경로가 확인되지 않았습니다.
- 결론: 당시에는 CI gate를 `critical` 기준으로 유지하고, 위 4건은 upstream 릴리스 또는 안전한 대체 경로가 나올 때까지 `tracked exception`으로 관리했습니다.

## 2026-04-22 런타임 Audit 후속 조치

- 실행: `npm run audit:runtime`과 런타임 `npm audit --omit=dev --workspace @personal-erp/api --workspace @personal-erp/web --json`
- 조치:
  `@nestjs/config 4.0.3 -> 4.0.4`
  `@nestjs/swagger 11.2.6 -> 11.3.2`
  `next 15.5.14 -> 15.5.15`
- 결과:
  `lodash 4.18.1`, `path-to-regexp 8.4.2`, `next 15.5.15`로 갱신되었고 런타임 audit 결과는 `0 vulnerabilities`입니다.
- 결론: 2026-04-05 기준 tracked exception은 해소 완료로 전환했습니다.

## 2026-04-22 런타임 Audit Gate 강화

- 실행: `npm run audit:runtime`, `npm run audit:runtime:full`
- 조치:
  `npm run audit:runtime`를 `high` 게이트 + 만료형 allowlist 검증 스크립트로 전환했습니다.
  예외 파일은 `security/runtime-audit-allowlist.json`으로 고정했습니다.
- 결과:
  당시 런타임 audit full 결과는 `0 vulnerabilities`였고, allowlist entry도 `0`건입니다. 이후의 현재 판정은 위 최신 날짜별 보완사항 기록을 우선합니다.
- 결론:
  지금 시점에는 active exception 없이 `high` 게이트를 바로 유지하는 것이 합리적이며, 이후 unavoidable advisory가 생기면 만료일과 사유가 있는 allowlist로만 예외를 허용합니다.

## 해석

현재 검증체계는 성공 경로 계약, 인증, DTO validation, 접근 범위 검증, readiness/request-id 같은 운영 신호, 핵심 쓰기 흐름, 대표 브라우저 사용자 흐름까지를 자동으로 막는 상태입니다.
`npm run test:e2e`, `npm run test:prisma`는 빠른 기본 테스트와 분리된 대표 심화 검증으로 유지합니다.
다음 보강 우선순위는 공개 배포 기준 health/HSTS/sitemap/Search Console 상태를 주기적으로 남기는 운영 증적 유지와 외부 감사 저장소/장기 보관 정책 초안 정리입니다.
