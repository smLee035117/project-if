# Project IF

Project IF는 선택형 웹 게임과 그 시나리오를 만들고 실행하는 도구입니다. 같은 행동이라도 플레이어가 아는 정보, 있는 곳, 행동하는 시점에 따라 장면과 결말이 달라집니다.

대표 시나리오 《부재중》은 금요일 새벽, 친구 지수와 2층 코인노래방에 들르면서 시작합니다. 도트 그림과 글로 진행하며, 결말마다 ‘부재중’이라는 제목과 이어지는 순간이 남습니다. 재난 대응 시뮬레이션에서 출발했지만, 지금은 평범한 밤의 선택과 그 뒤에 남는 것을 다루는 이야기에 무게를 둡니다.

![《부재중》의 노래방 장면](web/public/scenarios/absence_01/room.jpg)

작성 도구는 YAML 시나리오를 실행용 JSON으로 컴파일하고 검증합니다. 백엔드는 행동 결과를 판정하고 플레이 상태와 완료 기록을 저장합니다.

《부재중》의 두 플레이 경로를 비교하며, 앞선 선택이 같은 행동의 결과를 어떻게 바꾸는지 보여줍니다. **[32초 플레이 시연 (MP4)](https://github.com/smLee035117/project-if/releases/download/portfolio-demo/project_demo.mp4)** · [릴리스 페이지](https://github.com/smLee035117/project-if/releases/tag/portfolio-demo) (영상은 도트 그림을 적용하기 전 화면입니다.)

React 웹에서 시나리오를 선택하고 게스트로 플레이를 시작하거나 이어갈 수 있습니다. 엔딩에서는 선택한 행동과 그 결과를 확인할 수 있습니다.

## 시스템 구성

```mermaid
flowchart LR
  subgraph Authoring["작성 및 검증"]
    YAML["YAML 원본과 공통 정의"] --> Compiler["컴파일러"]
    YAML --> Impact["참조 및 변경 영향 분석"]
    Compiler --> Checks["런타임 Validator · 정적 진단 · 제한 경로 검증"]
    Checks --> JSON["버전별 런타임 JSON"]
  end
  subgraph Runtime["플레이 실행"]
    Web["React 웹"] <-->|"동일 출처 /v2 · 게스트 쿠키"| API["NestJS API"]
    API <--> Engine["상태 · 행동 · 시간 엔진"]
    API <--> Redis[("Redis · 플레이 · 활성 인덱스")]
    API --> MySQL[("MySQL · 게스트 세션 · 완료 결과")]
    Redis -->|"pending 결과"| Recovery["부팅 및 주기 복구"]
    Recovery --> MySQL
  end
  JSON -->|"시나리오 ID와 콘텐츠 버전으로 로드"| Engine
```

백엔드는 TypeScript(ESM), NestJS 12, Express, Redis 7, MySQL 8.4를 사용합니다. 프런트엔드는 React 19, TypeScript, Vite로 구성했습니다. API·저장소 통합 테스트는 Vitest와 Supertest, 웹 테스트는 Vitest와 React Testing Library를 사용합니다.

## 핵심 설계

- **시간과 상태로 분기하는 엔진.** 행동에는 고정 시간이나 현재 상태에 따른 동적 목표 시각을 사용할 수 있습니다. 엔진은 그 구간의 시간 사건을 처리하고, 행동 시작·종료 상태를 참조해 결과 하나를 선택합니다. 조건부 문단과 효과를 사용하면 공통 서술과 상태 변경을 공유하면서 조건에 따라 필요한 부분을 적용할 수 있습니다. 공개 화면에는 서버가 판정한 서술과 선택지가 표시됩니다.
- **작성 원본과 실행 데이터 분리.** 매니페스트가 장면·엔딩·시간축과 이름 있는 조건, 공통 행동·결과 목록을 연결합니다. 컴파일러는 YAML을 결정론적 JSON으로 변환합니다. 변경 영향 분석은 직접·간접 참조를 추적해 실제 배치 위치를 알려 줍니다. 정적 진단과 경로 탐색은 참조 오류와 제한된 입력·경로에서의 실행 오류를 찾는 데 함께 사용합니다. [작성 및 검증 가이드](docs/SCENARIO_AUTHORING.md)
- **동시 요청과 저장 실패 처리.** 게스트 세션은 MySQL에 토큰 해시로 저장하며 발급 후 7일간 유효합니다. Redis Lua는 같은 게스트·시나리오에 활성 플레이 하나를 보장하고, CAS로 같은 리비전의 변경 요청 중 하나만 반영합니다. 엔딩 상태와 pending 결과를 Redis에 원자적으로 기록하고, MySQL 저장 성공 후 pending을 제거합니다. 같은 결과의 재저장을 허용해 부팅과 60초 주기에서 복구할 수 있습니다. [API 및 오류 복구 계약](docs/API_CONTRACT_V2.md)
- **게스트 정리와 서버 종료.** 정리는 유예 기간이 지난 세션을 기본 키 순서로 처리하며 사용자와 완료 결과를 보존합니다. MySQL 교착은 전체 트랜잭션을 제한적으로 재시도합니다. 게스트 발급 제한은 신뢰하는 프록시 경로에서만 전달 주소를 사용하고, 개발 경로는 직접 루프백 요청을 사용합니다. 종료 시 정리와 복구 타이머를 멈추고 진행 중인 작업을 기다린 뒤 DB·Redis 연결을 닫습니다. [운영 설정과 검증 근거](docs/BACKEND_RELEASE_CHECKLIST.md)
- **진행 중 플레이의 콘텐츠 버전 관리.** 신규 플레이는 레지스트리의 현재 버전으로 시작합니다. 현재 《부재중》의 신규 플레이에는 `0.7.3`을 사용합니다. 기존 플레이는 저장된 버전으로 이어가므로, 새 플레이의 기본 버전을 바꿔도 해당 버전이 등록돼 있으면 계속 진행할 수 있습니다. `0.7.0`처럼 등록에서 제외된 버전의 진행 중 플레이는 만료 처리하며, 같은 게스트는 새 플레이를 시작할 수 있습니다. [버전별 플레이 처리](docs/ABSENCE_PHASE6_RELEASE.md#버전별-플레이-처리)

## 로컬 실행

아래 절차는 로컬 HTTP 실행용입니다. Docker Engine 또는 Docker Desktop과 Docker Compose가 필요합니다. API는 호스트 포트 `3000`, 웹 개발 서버는 `5173`을 사용합니다. Node.js 26 환경에서 실행을 검증했습니다.

저장소 루트에서 [`.env.docker.example`](.env.docker.example)을 `.env.docker`로 복사하고 MySQL 비밀번호를 설정합니다. Windows PowerShell에서는 복사에 `Copy-Item .env.docker.example .env.docker`를 사용합니다.

```sh
docker compose --env-file .env.docker up -d --build --wait --wait-timeout 360
curl http://127.0.0.1:3000/v2/scenarios
```

Redis와 MySQL은 Compose 내부 네트워크에서 실행됩니다. 최초 기동 시 볼륨에 스키마가 초기화됩니다. 기존 볼륨에 대한 스키마 변경은 별도로 적용합니다.

별도 터미널에서 웹을 실행하고 `http://localhost:5173`을 엽니다.

```sh
cd web
npm ci
npm run dev
```

Vite가 같은 출처의 `/v2` 요청을 `http://localhost:3000`으로 프록시합니다. 실행을 마치면 저장소 루트에서 `docker compose --env-file .env.docker down`으로 컨테이너를 종료할 수 있습니다. 볼륨은 유지됩니다. [API 로컬 실행과 격리 테스트](api/README.md) · [웹 실행과 상태 복구](web/README.md)

## 자동 검증과 최종 통합 결과

GitHub Actions에서 `main`의 `237df36` 커밋 검증이 통과했습니다. 같은 코드 기준으로 **API 테스트 655개(44개 파일)**, **E2E 테스트 2개**, **Web 테스트 71개**입니다. CI는 웹 빌드와 API 이미지 빌드, 《부재중》 실행용 JSON의 재생성 비교와 제한된 경로 탐색도 수행합니다. [CI 실행 결과](https://github.com/smLee035117/project-if/actions/runs/52298331306) · [CI 설정](.github/workflows/ci.yml)

《부재중》 `0.7.3`의 경로 탐색은 5,000개 상태 한도에 도달했습니다. 탐색한 경로에서 실행 오류는 발견되지 않았으며, 미탐색 경로와 정적 분석에서 판단을 보류한 진단 35건이 남아 있습니다. [콘텐츠 검증 범위](docs/ABSENCE_PHASE6_RELEASE.md#ci와-검증-범위)

- **MySQL 교착 검증 (`c09c786`).** 기준 이미지에서 게스트 발급 60건 중 2건에서 교착을 재현했습니다. 수정본에서는 단일·다중 정리를 포함한 발급 360건이 실패나 추가 교착 없이 완료됐습니다. [안정화 커밋 CI](https://github.com/smLee035117/project-if/actions/runs/49116663322)
- **브라우저 통합 검증 (`c921e05`).** 로컬 Edge에서 장면과 선택지, 엔딩, 《부재중》 이어하기와 포기 후 재시작을 확인했습니다. 완료 결과 두 건이 Redis와 MySQL에서 일치했고, 운영 이미지에서 이전 콘텐츠 버전의 저장본을 이어가는 것도 확인했습니다. [통합 기준 커밋 CI](https://github.com/smLee035117/project-if/actions/runs/49091423263)

## 남은 범위

- 실서비스의 HTTPS·프록시·쿠키 설정, 데이터 백업·복구를 배포 환경에서 확인합니다.
- 사용자와 완료 결과의 장기 보관 정책, Web 개발 의존성 감사 항목은 별도 유지보수 범위입니다. [백엔드](docs/BACKEND_RELEASE_CHECKLIST.md) · [프런트엔드](docs/FRONTEND_RELEASE_CHECKLIST.md) 체크리스트
- V1 HTTP와 실행기는 제거했습니다. 운영 V1 쓰기 중단과 남은 pending의 복구를 확인할 때까지 V1 복구와 결과 테이블을 유지합니다.
- 추가 시나리오를 만들기 쉽도록, 화면 코드에 고정한 장면별 그림 연결을 시나리오 데이터로 옮깁니다.

[기능별 구현 대조표](docs/IMPLEMENTATION_MATRIX.md) · [백엔드 배포 체크리스트](docs/BACKEND_RELEASE_CHECKLIST.md) · [프런트엔드 배포 체크리스트](docs/FRONTEND_RELEASE_CHECKLIST.md)
