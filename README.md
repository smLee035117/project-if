# Project IF

Project IF는 재난·생존 상황에서 사용자가 선택한 행동이 다음 장면과 결말을 바꾸는 인터랙티브 시나리오 프로젝트입니다. 같은 행동도 위치, 자원, 획득한 정보, 사건의 진행에 따라 다른 결과를 만듭니다. 시나리오 규칙을 JSON으로 선언하고 공통 엔진에서 실행하도록 설계해, 콘텐츠 작성과 플레이 상태 처리를 분리했습니다.

**백엔드 MVP, 프론트엔드 MVP 및 백엔드 Docker 환경 구축을 완료했습니다.** 공개 시나리오 목록 조회, 게스트 인증, 플레이 생성 및 이어하기, 행동 선택, 포기, 엔딩과 행동 이력 조회를 구현했습니다.

Docker Compose를 통해 NestJS, Redis, MySQL 실행 환경을 구성했으며, 별도의 테스트 환경에서 신규 데이터베이스 초기화부터 서비스 테스트 361개와 E2E 테스트 1개가 모두 통과하는 것을 확인했습니다. 외부 서비스 배포는 아직 진행하지 않았습니다.

현재 공개 시나리오는 **「퇴근하겠습니다」(`office_fire_01`)** 한 작품이며, 나머지 시나리오는 콘텐츠 검증을 위해 비공개 상태로 관리합니다.

## 아키텍처

```mermaid
flowchart LR
    Client["브라우저 / API 클라이언트"] -->|"게스트 쿠키 · REST"| API["NestJS V2 API"]
    Data["시나리오 JSON"] --> Engine["검증 · 상태 · 행동 · 시간 엔진"]
    API <--> Engine
    API -->|"공개 PlayViewV2"| Client
    API -->|"플레이 · 활성 인덱스 · Lua CAS"| Redis[("Redis")]
    API -->|"게스트 세션 · 완료 결과"| SQL[("MySQL")]
    Redis -->|"Pending 종료 결과"| Recovery["부팅 · 60초 주기 복구"]
    Recovery --> SQL
```

Node.js와 TypeScript(ESM), NestJS 12 및 Express로 REST API를 구현했습니다. Redis와 Lua로 진행 상태와 동시성을 관리하고, MySQL(`mysql2`)에 게스트 세션과 완료 결과를 저장합니다. DTO 검증에는 `class-validator`, 테스트에는 Vitest 4와 Supertest를 사용합니다.

### 시나리오 엔진

등록된 JSON을 로드·검증한 뒤 장면, 행동, 조건, 효과, 엔딩을 공통 엔진에서 처리합니다. 내부 상태는 세계(`world`), 플레이어(`player`), 지식(`knowledge`)으로 구성됩니다. 공개 View에는 현재 장면과 획득한 정보, 행동별 실행 가능 여부가 담깁니다.

행동을 실행하면 `durationMinutes`만큼 가상 시간이 흐릅니다. 엔진은 그 구간의 절대 시각 이벤트와 예약된 상대 이벤트를 적용한 다음, 행동 시작·종료 시점의 상태와 시간을 참조해 일치하는 결과 하나를 고릅니다. 효과를 반영한 뒤 현재 장면 유지(`STAY`), 이동(`GOTO`), 종료(`END`)를 처리합니다. 상대 이벤트는 진행 중 행동의 상태 변화로 트리거가 거짓에서 참으로 바뀌면 행동 종료 시각을 기준으로 예약합니다. 다음 행동이 예정 시각에 도달하면 효과를 적용하고 처리 이력으로 중복 실행을 막습니다. 가상 시간은 사용자가 화면에 머무르는 동안 흐르지 않습니다.

### 플레이 생명주기와 일관성

- **게스트 인증** — 시작 시 게스트 토큰을 발급하거나 유효한 세션을 재사용합니다. 브라우저는 HttpOnly 쿠키를 보내고, 서버는 해시와 만료 시각을 MySQL에서 확인합니다. 세션은 발급 후 7일이며 플레이 ID 요청마다 소유권을 확인합니다.
- **생성·이어하기** — Redis Lua가 `play:v2` 상태와 `active:v2` 인덱스를 함께 생성합니다. 같은 게스트·시나리오에 진행 중 플레이가 있으면 중복 시작을 `409`로 거절합니다. 프론트엔드는 시나리오별 활성 조회에서 이어하기 대상을 찾습니다.
- **행동·포기** — Lua CAS가 저장된 버전, 진행 상태, 플레이의 식별 정보를 검사하고 한 요청만 같은 버전을 변경하도록 합니다. 시작과 변경 성공 시 플레이 TTL은 1시간이며 조회로 연장되지 않습니다. 진행 중에는 해당 활성 인덱스도 갱신됩니다. 성공·실패·포기 시 활성 인덱스가 제거되고, 포기 후 새 플레이를 시작할 수 있습니다.
- **완료 결과·복구** — 성공·실패 상태를 Redis에 기록할 때 TTL 없는 Pending 결과도 같은 Lua 실행에서 만듭니다. MySQL에 결과와 행동 이력을 저장한 뒤 Pending을 삭제합니다. 저장 경로에 장애가 나면 서버 부팅 시와 이후 60초 간격으로 재시도합니다. MySQL은 `playId`가 같고 내용도 같은 재저장을 허용합니다. 복구에는 Pending이 Redis에 남아 있어야 합니다.
- **행동 이력** — 성공적으로 반영된 행동의 장면, 문구, 결과와 가상 시각을 누적합니다. `CLEARED`·`FAILED`에서만 엔딩과 이력을 공개합니다. 포기·만료는 MySQL 완료 결과로 저장되지 않으며 Redis 만료 후 결과를 다시 조회하는 공개 API는 없습니다.

## API와 접근 정책

공개 V2 API 여섯 개는 시나리오 목록, 플레이 생성, 시나리오별 활성 조회, ID 조회, 행동, 포기를 제공합니다. 요청·응답과 오류 복구 흐름은 [V2 API 계약](docs/API_CONTRACT_V2.md)에 있습니다.

공개 목록에는 등록부에서 공개된 콘텐츠만 표시됩니다. 비공개 시나리오의 시작은 `test` 모드와 `development` 모드의 루프백 요청에서 허용됩니다. `/dev/scenarios`, `/dev/playground`, `/dev/plays/:playId/debug`는 루프백의 `development`에서만 열립니다. 디버그 조회에는 소유자 쿠키가 필요합니다.

백엔드에서 이전 V1 `/plays` API 경로는 `404`를 반환합니다. 웹의 `/plays/:playId`는 V2 플레이 화면 경로입니다. 서버는 `test` 모드를 제외하고 시작 시와 60초마다 기존 V1 pending을 계속 복구합니다. `user_play_log`에 결과를 멱등 저장한 뒤 Redis pending을 삭제합니다.

## Docker 실행

Docker 및 Docker Compose가 설치된 환경에서 별도의 로컬 MySQL, Redis 설치 없이 백엔드를 실행할 수 있습니다.

### 실행 전제 조건

- Docker Engine 또는 Docker Desktop 설치 및 실행
- `!reset` 문법을 지원하는 Docker Compose 사용
- 호스트의 3000번 포트 사용 가능
- 프론트엔드 실행 시 Node.js 22.12 이상 및 npm 필요

### 환경변수 설정

저장소 루트에서 `.env.docker.example`을 `.env.docker`로 복사하고 데이터베이스 비밀번호를 설정합니다.

실제 비밀번호를 포함하는 `.env.docker`는 Git에 등록하지 않습니다.

### 서비스 실행

```bash
docker compose --env-file .env.docker up -d --build --wait --wait-timeout 360
```

MySQL과 Redis의 Healthcheck가 성공한 이후 API 컨테이너가 시작됩니다. 최초 실행 시 MySQL 초기화에 추가 시간이 소요될 수 있습니다.

```bash
curl http://localhost:3000/v2/scenarios
```

API는 호스트의 `127.0.0.1:3000`을 통해 접근할 수 있습니다. Redis와 MySQL은 호스트에 포트를 공개하지 않고 Compose 내부 네트워크를 통해 연결합니다.

### 프론트엔드 실행

프론트엔드는 현재 Docker 외부에서 실행합니다.

```bash
cd web
npm ci
npm run dev
```

브라우저에서 `http://localhost:5173`에 접속합니다.

### 데이터 영속성

MySQL과 Redis는 각각 Named Volume을 사용합니다. Redis에는 AOF와 `appendfsync everysec`를 적용했습니다.

컨테이너를 삭제하고 재생성하더라도 Named Volume에 영속화된 데이터는 유지됩니다. Redis는 AOF의 appendfsync everysec 정책을 사용하므로 비정상 종료 시 최근 약 1초 이내의 변경 사항이 유실될 수 있습니다. 진행 중인 플레이는 TTL과 게스트 인증 조건이 유효한 경우 이어갈 수 있습니다.

```bash
docker compose --env-file .env.docker down
```

`down -v`는 Volume까지 삭제하므로 기존 데이터를 유지해야 하는 환경에서는 사용하지 않습니다.

MySQL 초기화 SQL은 신규 데이터 디렉터리 생성 시 실행됩니다. 기존 데이터베이스의 스키마 변경은 별도로 적용해야 합니다.

### Docker 테스트 환경

일반 실행 환경에 영향을 주지 않도록 별도 Compose 프로젝트를 사용합니다. 테스트 환경은 독립된 Network, Redis 및 MySQL Volume으로 구성됩니다.

```bash
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml up -d --wait --wait-timeout 360 redis mysql

docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml build api

docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml run --rm --no-deps api npm run test

docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml run --rm --no-deps api npm run test:e2e
```

### 테스트 환경 정리

```bash
docker compose -p project-if-test --env-file .env.docker -f compose.yaml -f compose.test.yaml down -v
```

위 명령은 테스트 전용 컨테이너, Network 및 Volume을 삭제합니다. 일반 실행 환경의 데이터를 삭제하지 않도록 프로젝트 이름을 반드시 확인합니다.

### 검증 결과

2026-12-01 기준:

- 백엔드 이미지 빌드 성공
- 신규 MySQL 및 Redis Volume에서 서비스 테스트 34개 파일, 361개 테스트 통과
- 별도 E2E 테스트 1개 파일, 1개 테스트 통과
- 컨테이너 재생성 이후 플레이 상태 및 종료 결과 유지 확인
- 기존 데이터에 의존하던 V1 통합 테스트의 Fixture 개선
- 환경변수 기반 Redis 테스트 접속 설정

개인 학습용 테스트는 서비스 테스트 집계에서 제외했습니다.


## 로컬 실행

1. Node.js 22.12 이상을 충족하는 런타임과 npm, MySQL, Redis를 준비합니다. MySQL 데이터베이스를 먼저 생성하고 그 데이터베이스에 [기본 스키마](db/schema.sql), [V1 결과 테이블](db/001_user_play_log.sql), [V2 결과 테이블](db/002_user_play_log_v2.sql), [행동 이력 컬럼](db/migrations/20261118_add_action_history_v2.sql) 순서로 적용합니다. 이력 마이그레이션은 컬럼이 없을 때 한 번 적용합니다.
2. 저장소 루트에서 [`.env.example`](.env.example)을 `.env`로 복사합니다. `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`을 로컬 MySQL 설정에 맞추고 `REDIS_URL`을 지정합니다. Redis URL 기본값은 `redis://127.0.0.1:6379`, HTTP 포트 기본값은 `3000`입니다.
3. Redis와 MySQL을 실행하고 저장소 루트에서 다음을 실행합니다. 서버는 `api/`를 작업 디렉터리로 사용해 `../.env`, `../data/`, 개발 Playground의 `public/`을 해석합니다.

   ```powershell
   cd api
   npm.cmd ci
   $env:NODE_ENV = 'development'
   npm.cmd run start:dev
   ```

4. 별도 터미널에서 공개 목록을 확인합니다. 로컬 수동 플레이는 브라우저에서 `http://localhost:3000/dev/playground`를 엽니다.

   ```powershell
   curl.exe -i http://localhost:3000/v2/scenarios
   ```

### 검증

```powershell
cd api
npm.cmd run build
npm.cmd test
```
서비스 검증 범위에는 엔진 단위 테스트, HTTP DTO·인증·접근 제한, Redis TTL·CAS, MySQL 결과·이력 저장, Pending 복구 및 실제 시나리오 통합 테스트가 포함됩니다.

로컬에서 통합 테스트를 실행할 때는 실제 서비스 데이터와 분리된 Redis 및 MySQL 환경을 사용해야 합니다. 재현 가능한 독립 테스트 환경이 필요한 경우 위의 Docker 테스트 환경을 사용합니다.

배포 전 재현 조건은 [백엔드 릴리스 체크리스트](docs/BACKEND_RELEASE_CHECKLIST.md)에 기록했습니다.

## 다음 개발 범위

- GitHub Actions 기반 자동 빌드 및 테스트(CI)
- 프론트엔드 컨테이너화
- 공개 서비스 배포 및 운영 환경 검증
- 시나리오 콘텐츠 품질 개선 및 추가 제작

- [V2 API 계약](docs/API_CONTRACT_V2.md)
- [백엔드 기능 동결 및 배포 체크리스트](docs/BACKEND_RELEASE_CHECKLIST.md)
- [V2 제품 요구사항](docs/PRODUCT_REQUIREMENTS_V2.md)
- [기능별 구현 대조표](docs/IMPLEMENTATION_MATRIX.md)
- [2026-11-19 개발 기록](docs/DEVELOPMENT_STATUS_20261119.md)
