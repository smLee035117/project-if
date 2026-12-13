# Project IF API

NestJS API는 콘텐츠 버전별로 시나리오를 로드하고, 사용자 요청을 검증해 플레이 상태와 완료 결과를 저장합니다. 공개 엔드포인트와 응답은 [V2 API 계약](../docs/API_CONTRACT_V2.md)을 참고하세요.

## 실행

가장 간단한 실행 방법은 [저장소 루트의 Docker 절차](../README.md#로컬-실행)입니다. API를 직접 실행할 경우 Redis와 MySQL을 먼저 준비하고, 새 MySQL 데이터베이스에 아래 SQL을 순서대로 적용합니다.

1. [사용자와 세션 스키마](../db/schema.sql)
2. [V1 결과 테이블](../db/001_user_play_log.sql)
3. [V2 결과 테이블](../db/002_user_play_log_v2.sql)
4. [V2 행동 이력 컬럼](../db/migrations/20261118_add_action_history_v2.sql). 이미 컬럼이 있으면 생략합니다.

저장소 루트에서 [`.env.example`](../.env.example)을 `.env`로 복사해 DB 접속값과 `REDIS_URL`을 설정합니다. API는 `api/`에서 실행하며, 이 디렉터리를 기준으로 `../.env`, `../data`, `public/`을 읽습니다. 기본 포트는 `3000`, Redis URL 기본값은 `redis://127.0.0.1:6379`입니다.

아래 명령은 PowerShell 기준입니다. Bash에서는 `npm`을 사용하고 `NODE_ENV=development npm run start:dev`로 시작할 수 있습니다.

```powershell
cd api
npm.cmd ci
$env:NODE_ENV = 'development'
npm.cmd run start:dev
```

`http://127.0.0.1:3000/v2/scenarios`에서 공개 목록을 확인합니다. 루프백의 개발 모드에서는 `http://127.0.0.1:3000/dev/playground`에서 수동 플레이와 디버그 조회를 사용할 수 있습니다.

직접 연결은 `TRUST_PROXY_HOPS=0`을 사용합니다. 프록시 환경에서는 실제 단계 수와 신뢰하는 IP 또는 CIDR 목록(`TRUST_PROXY_ADDRESSES`)을 함께 설정합니다. 이 설정은 신규 게스트 발급 제한의 IP 판정에 적용됩니다. [배포 프록시 확인 항목](../docs/BACKEND_RELEASE_CHECKLIST.md#배포-전-확인)

## Docker 테스트

저장소 루트에서 실행합니다. 아래 명령은 일반 실행과 구분된 Compose 프로젝트의 Redis·MySQL을 사용합니다. `.env.docker` 준비는 루트의 실행 절차를 따릅니다.

```sh
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml up -d --wait --wait-timeout 360 redis mysql
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml build api
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml run --rm --no-deps api npm test
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml run --rm --no-deps api npm run test:e2e
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml down
```

호스트에서 실행할 때는 `api/`에서 `npm run build`, `npm test`, `npm run test:e2e`를 사용합니다. 통합 테스트에는 전용 Redis·MySQL을 지정합니다.

후속 안정화 `c09c786`에서 API 642/642와 E2E 2/2를 확인했습니다. [검증 결과](../README.md#자동-검증과-최종-통합-결과)

## 시나리오 컴파일과 검증

`api/`에서 개발 의존성을 설치한 뒤 실행합니다.

```sh
npm run build
npm run scenario:compile -- scenario-sources/absence-pilot/manifest.yaml scenario-examples/absence-pilot.json --strict --explore
npm run scenario:check-pilot
npm run scenario:check-absence
npm run scenario:impact -- scenario-sources/absence/manifest.yaml condition exposure_started_in_room_or_stairs --summary
```

컴파일 명령은 지정한 JSON을 생성합니다. 두 `scenario:check-*` 명령은 체크인된 JSON과 바이트를 비교하며, 부재중 검사는 CI에서도 같은 한도로 실행합니다. 진단, 작성 문법, 기존 JSON 가져오기는 [작성 가이드](../docs/SCENARIO_AUTHORING.md)를 참고하세요.

## 복구 및 버전

서비스는 `test` 모드를 제외하고 부팅 시와 60초마다 V1·V2 pending 결과를 복구합니다. V1 HTTP와 실행기는 제거됐으며, 남은 V1 결과는 `user_play_log`에 멱등 저장한 뒤 Redis에서 제거합니다. 운영 V1 쓰기가 중단되고 남은 pending의 저장을 확인한 후에 복구 종료를 검토합니다. [배포 체크리스트](../docs/BACKEND_RELEASE_CHECKLIST.md) · [콘텐츠 전환과 롤백](../docs/ABSENCE_PHASE6_RELEASE.md)
