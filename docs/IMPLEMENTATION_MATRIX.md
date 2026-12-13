# Project IF V2 기능 명세와 구현 대조표

`c09c786`의 안정화 결과와 `c921e05`의 실제 브라우저 통합 검증을 기준으로 정리합니다. 제품 정책의 배경은 [V2 제품 요구사항](PRODUCT_REQUIREMENTS_V2.md), 요청·응답은 [V2 API 계약](API_CONTRACT_V2.md)을 참고하세요.

| 요구사항 | 현재 구현과 검증 | 남은 범위 |
| --- | --- | --- |
| F01 목록·첫 장면 | `GET /v2/scenarios`가 공개 ID·제목·콘텐츠 버전을 반환합니다. 웹 선택 화면에서 퇴근하겠습니다와 부재중을 표시하고 생성 응답의 첫 장면과 선택지를 렌더링합니다. | 새 작품 제작 및 공개 등록 |
| F02 게스트·수명·소유권 | 게스트 쿠키와 MySQL 세션은 발급 후 7일입니다. 플레이 생성·변경 성공 시 Redis TTL은 1시간이며 조회로 갱신되지 않습니다. ID 조회와 변경은 세션 및 소유권을 검사합니다. 새 게스트 발급은 IP별로 제한하고, 유예 기간이 지난 세션을 주기적으로 정리합니다. 사용자 행은 보존합니다. | 배포 HTTPS에서 쿠키 검증, 신뢰할 프록시 설정, 사용자 및 완료 기록 보관 정책 결정 |
| F03 시작·이어하기·포기 | Lua가 게스트·시나리오별 활성 플레이 중복 생성을 차단합니다. 웹은 활성 조회로 이어가고, 사용자 확인 후 포기와 신규 생성을 순서대로 실행합니다. 실제 Edge에서 재개·포기·재시작을 확인했습니다. | 추가 브라우저 및 모바일 검증 |
| F04 장면·행동·효과·시간 | 고정·동적 행동 시간, 절대·상대 사건, 조건부 서술과 효과를 지원합니다. 행동 시작·종료 상태로 결과를 선택하고, 자동 기록과 관찰 사건 서술을 적용할 수 있습니다. | 시나리오별 미탐색 경로 검증과 콘텐츠 개선 |
| F05 엔딩·회고 | 성공과 실패에 엔딩·행동 이력을 제공하고 웹에서 표시합니다. 두 공개 작품의 정상 엔딩과 결과·이력 저장을 실제 브라우저 흐름으로 확인했습니다. | 화면 표현과 선택 근거·출처 콘텐츠 보강 |
| F06 동시성·복구 | Redis Lua CAS가 종료 상태와 pending을 원자적으로 기록합니다. MySQL 멱등 저장, 부팅·주기 복구, 웹 상태 재조회를 검증합니다. 게스트 발급·정리의 교착을 제한적으로 재시도하고 종료 시 진행 중인 정리·복구를 기다립니다. V1 HTTP와 실행기를 제거했고 기존 V1 pending 복구는 유지합니다. | 운영 Redis 영속성·장애 복구 검증, V1 pending 소진 확인, 요청 결과 재생 정책 |
| F07 콘텐츠·버전 | YAML에서 런타임 JSON을 생성하고, 새 플레이에는 현재 콘텐츠 버전을 고정합니다. 부재중 `0.6.0`과 `0.6.0-candidate.8.1`을 함께 로드하고 전환·롤백 후 기존 저장본 재개를 검증했습니다. | 추가 콘텐츠 제작, 등록·배포 검증. 부재중의 제한 탐색 밖 경로 |
| F08 웹·운영 | React 웹과 로컬 Playground, Docker Compose 기반 API·Redis·MySQL, GitHub Actions를 구성했습니다. 새 볼륨 초기화와 Vite 동일 출처 프록시 연결을 확인했습니다. | 외부 배포, 운영 HTTPS·프록시·모니터링, 화면 품질 개선 |
| 작성 도구 | 공통 조건·행동·결과 목록을 재사용합니다. 컴파일러의 참조 위치 진단, 변경 영향 보고서, Validator와 제한 탐색으로 수정 범위를 확인합니다. | 새 콘텐츠의 저작과 회귀 검증 |

## 코드와 검증 근거

- 공개 목록·접근·플레이 계약은 [등록부](../api/src/plays/scenario-registry-v2.ts), [목록 HTTP 테스트](../api/src/plays/scenarios-v2.http.spec.ts), [V2 HTTP 테스트](../api/src/plays/plays-v2.http.spec.ts), [V1 경로 제거 E2E](../api/test/app.e2e-spec.ts), [개발용 HTTP 테스트](../api/src/plays/dev-scenarios.http.spec.ts)에서 확인합니다.
- 행동·시간은 [행동 엔진](../api/src/plays/action-engine-v2.ts), [시간 엔진](../api/src/plays/time-engine-v2.ts), [행동 시간 테스트](../api/src/plays/action-duration-v2.spec.ts), [공개 시나리오 통합 테스트](../api/src/plays/office-fire-v2.http.integration.spec.ts)를 참고하세요. 작성법과 진단은 [작성 가이드](SCENARIO_AUTHORING.md)에 있습니다.
- 저장과 복구는 [Redis 통합 테스트](../api/src/redis/redis.service.integration.spec.ts), [MySQL 통합 테스트](../api/src/database/database-v2.integration.spec.ts), [V1 복구 테스트](../api/src/plays/plays.recovery.integration.spec.ts), [V2 복구 테스트](../api/src/plays/plays-v2.recovery.integration.spec.ts), [복구 스케줄러](../api/src/plays/play-recovery-bootstrap.service.ts)를 참고하세요.
- 브라우저와 깨끗한 체크아웃의 검증 결과는 [루트 README](../README.md#자동-검증과-최종-통합-결과), 콘텐츠 버전 및 탐색 한계는 [전환 기록](ABSENCE_PHASE6_RELEASE.md), 배포 전 작업은 [백엔드](BACKEND_RELEASE_CHECKLIST.md)·[프런트엔드](FRONTEND_RELEASE_CHECKLIST.md) 체크리스트에 있습니다.

## 과거 기록

[MVP 초기 계획](MVP_PLAN.md), [초기 세션 설계](play-session-design.md), [RC2.1 호환성 감사](V2_SCENARIO_COMPATIBILITY_AUDIT.md), [2026-11-19 개발 인계](DEVELOPMENT_STATUS_20261119.md)는 각각 작성 시점의 설계와 개발 기록입니다.
