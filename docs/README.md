# 문서 인덱스

이 폴더는 현재 기준 문서와 이력성 문서를 구분해서 관리합니다.
현재 구현 범위, 운영 흐름, 아키텍처, API, 검증 기준을 먼저 읽고, 완료 문서는 배경 맥락과 실행 이력을 확인할 때만 내려갑니다.

현재 구현 여부는 `CURRENT_CAPABILITIES.md`, `API.md`, 실제 코드 표면을 우선합니다.
중기 방향은 `PROJECT_PLAN.md`, 완료한 세부 실행 로그는 `completed/`에 둡니다.
문서/코드 표면 정합성은 `npm run docs:check`로 확인합니다.

## 먼저 읽을 문서

1. `../README.md`
   저장소 진입점, 빠른 시작, 주요 명령, 상위 문서 링크를 확인합니다.
2. `PORTFOLIO_PROJECT_BRIEF.md`
   포트폴리오 관점에서 프로젝트 목적, 구현 범위, 도메인, 아키텍처, 검증 체계를 압축해서 확인합니다.
3. `portfolio-ppt/README.md`
   제출용 PPT 산출물, 발표 보조 노트, 화면 캡처 교체 기준을 확인합니다.
4. `CURRENT_CAPABILITIES.md`
   현재 코드베이스에 실제로 구현된 기능과 운영 지원 범위를 한 번에 확인합니다.
5. `DEMO_GUIDE.md`
   데모 계정 기준 월 운영 사이클과 추천 화면 순서를 확인합니다.
6. `ARCHITECTURE.md`
   워크스페이스 구조, 모듈 경계, 컨텍스트 지도를 확인합니다.
7. `API.md`
   현재 노출된 HTTP 표면과 인증/쓰기 흐름을 빠르게 확인합니다.

## 현재 기준 문서

### 저장소 루트 문서

- `../README.md`: 저장소 첫 진입점, 빠른 시작, 현재 구현 범위 요약
- `../LICENSE`: 프로젝트 자체 소스코드와 문서의 MIT 라이선스
- `../THIRD_PARTY_NOTICES.md`: 서드파티 의존성, Docker 이미지, 배포 시 확인할 라이선스 고지
- `../ENVIRONMENT_SETUP.md`: 로컬/운영 env와 secret-dir 구성 기준
- `../CONTRIBUTING.md`: PR, 검증, 문서 갱신 기준
- `../PORTFOLIO_ARCHITECTURE_GUIDE.md`: 포트폴리오 관점의 구조 판단과 아키텍처 설명

### 제품 현재 상태

- [2026-12-26 ERP 전수점검 보고서](./ERP_REVIEW_2026-12-26.md)에서 영역별 업무 적합성, 거래 대조 결과와 적용 전 확인 사항을 확인합니다.
- `PORTFOLIO_PROJECT_BRIEF.md`: 포트폴리오용 프로젝트 요약, 핵심 도메인, 아키텍처 판단, 검증 증거 압축본
- `portfolio-ppt/README.md`: 제출용 PPT 산출물, 발표자 노트, 화면 캡처 교체 기준
- `PORTFOLIO_PPT_DRAFT.md`: 별도 포트폴리오 PPT 제작 설계서와 슬라이드 구성 이력
- `CURRENT_CAPABILITIES.md`: 현재 구현된 화면, API 모듈, 운영 지원 기능, 검증 가드 요약
- `DEMO_GUIDE.md`: 데모 계정 기준 월 운영 한 사이클과 추천 메뉴 진행 순서
- `ACCOUNTING_MODEL_BOUNDARY.md`: 레거시 `Transaction` 제거 이후 회계 경계와 현재 기준 원장
- 공개 홈 검색 노출 기준은 `README.md`, `CURRENT_CAPABILITIES.md`, `OPERATIONS_CHECKLIST.md`, `DOCKER_DEPLOYMENT.md`, `apps/web/src/shared/seo/site.ts`를 함께 봅니다.
- 최신 진행월 기준 월 운영 정책, 업로드 배치 초기화, 차량 운영비 회계 연동, 자금수단별 현황 기준은 `CURRENT_CAPABILITIES.md`, `DEMO_GUIDE.md`, `API.md`, `domain/business-logic-draft.md`, `domain/core-entity-definition.md`를 우선합니다.

### 아키텍처와 도메인

- `ARCHITECTURE.md`: 워크스페이스 구조와 컨텍스트 경계
- `domain/README.md`: 도메인 기준 문서 읽는 순서와 경계
- `domain/business-logic-draft.md`: 운영 사이클, 상태, 권한 정책 상위 기준
- `domain/core-entity-definition.md`: 핵심 엔티티, 불변조건, 관계, 구현 우선순위
- `adr/`: 장기 구조 결정을 기록한 ADR

### 개발, 운영, 품질

- `API.md`: 구현된 엔드포인트와 인증/쓰기 흐름 요약
- `DEVELOPMENT_GUIDE.md`: 구현 순서와 문서 동기화 절차
- `OPERATIONS_CHECKLIST.md`: 배포, 수동 스모크 체크, 운영 장애 대응 절차
- `DOCKER_DEPLOYMENT.md`: Docker Compose 기반 API/Web/MySQL 배포 절차
- `SERVER_DOCKER_COMMANDS.md`: 실제 서버에서 MySQL, 마이그레이션, API, seed, Web을 수동 실행하는 명령 모음
- `ERROR_HANDLING_AND_LOGGING.md`: 예외 처리와 최소 로깅 기준
- `VALIDATION_NOTES.md`: 실제 검증 범위와 남은 공백
- `PROJECT_PLAN.md`: 중기 제품 로드맵
- `FALLBACK_POLICY.md`: 데모 대체 응답 사용 기준
- `DESIGN_SYSTEM.md`: UI 기준

### 보안 기준

- `ASVS_L2_EXECUTION_PLAN.md`: 보안 기준 실행 계획
- `ASVS_L2_BASELINE_MATRIX.md`: 보안 기준선과 근거 매트릭스

## 완료 문서

- [`completed/README.md`](./completed/README.md): 완료된 실행 계획, 설계 기록, 단계별 기준선 인덱스
- `completed/`: 이미 수행했거나 특정 단계의 실행 기준으로 사용했던 이력성 문서를 보관합니다.

완료 문서는 배경 맥락과 의사결정 이력을 남기기 위한 용도이며, 현재 기준 문서를 대체하지 않습니다.
