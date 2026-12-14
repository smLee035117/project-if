# 부재중 Phase 6 공개 버전 전환

개발 브랜치의 `absence_01.currentVersion`은 `0.7.0`이다. 레지스트리는 세 버전을 유지한다. 실제 서비스의 배포는 별도 작업이다. [버전 레지스트리](../api/src/plays/scenario-registry-v2.ts)

| 버전 | 등록 파일 | SHA-256 |
| --- | --- | --- |
| `0.6.0-candidate.8.1` | `data/absence_01.json` | `3d7bb68cdacde579fdcafdee250bc2897047ee4773980d0a1d78657823a68add` |
| `0.6.0` | `data/versions/absence_01/0.6.0.json` | `2bc0a772667ca59ac28bd0296f4c8f5a4aa48b5855a500bb6175e19536db60f8` |
| `0.7.0` | `data/versions/absence_01/0.7.0.json` | `c01dd1f343793286ce31402eb650e8eb3d4ff9942bf654f29ad66e33360c9019` |

`0.6.0` 파일은 검증한 `api/scenario-examples/absence-release.json`의 바이트를 그대로 사용한다. `0.7.0` 파일은 `api/scenario-sources/absence-0.7.0/`에서 생성한 `api/scenario-examples/absence-0.7.0.json`과 같다. `scenario:check-absence`는 현재 버전인 `0.7.0`을 검사한다. 릴리스 파일에는 LF 체크아웃을 지정했다. [시나리오 매니페스트](../api/scenario-sources/absence/manifest.yaml)

## 버전별 플레이 처리

공개 목록과 새 플레이는 시나리오의 `currentVersion`을 사용한다. 활성 조회, ID 조회, 행동 제출, 포기는 Redis `scenarioVersion`에 해당하는 파일을 읽는다. 로더는 요청한 ID와 버전이 JSON의 헤더와 일치하는지 확인한다. 저장된 버전이 등록에 없거나 파일이 없으면 `409`로 응답하며 플레이와 활성 인덱스를 보존한다. 디스크의 JSON 헤더가 잘못됐거나 콘텐츠가 손상된 경우에는 서버 오류로 처리한다.

Redis 키와 MySQL 스키마는 기존 구조를 사용한다. 동시성에 쓰이는 플레이 리비전인 `view.version`과 콘텐츠 버전은 별개다. 기존 ID와 이력은 해당 콘텐츠 버전으로 실행하고 저장한다. 종료 결과 복구는 pending에 이미 확정된 콘텐츠 버전과 이력을 MySQL에 저장하므로 파일을 다시 해석할 필요가 없다. 같은 게스트·시나리오의 활성 플레이 제한은 버전을 건너 유지된다.

## 배포와 롤백 순서

1. 후보의 바이트 동일성, 제한 회귀 결과와 엄격 탐색 범위를 확인하고 전환 승인을 받는다. 운영 파일과 버전 이름을 재사용해 덮어쓰지 않는다.
2. 공개 포인터가 `0.6.0-candidate.8.1`인 상태에서 두 파일과 `versions` 매핑을 함께 배포한다. 이미지 안에서 각 파일의 SHA-256을 확인한다.
3. `currentVersion`을 변경하기 전에 모든 서비스 인스턴스가 두 버전의 파일과 매핑을 읽을 수 있는지 확인한다. 그런 뒤 `currentVersion`을 `0.6.0`으로 전환한다. 두 버전에서 신규 생성·조회·행동·종료 및 pending 복구를 점검한다.
4. 되돌릴 때는 신규 생성 포인터만 기존 버전으로 복원하고, 후보 버전 플레이가 계속 조회·진행·복구될 수 있도록 두 파일을 유지한다. DB 이력을 버전 간 비교할 때는 `(scenario_version, fromSceneId, actionId)`를 사용한다. [행동 ID 매핑](../api/scenario-sources/absence/action-id-map.json)

## CI와 검증 범위

CI의 현재 콘텐츠 관문은 `npm run scenario:check-absence`다. YAML 파싱과 Validator를 실행하고, 재컴파일 결과를 검토용 JSON의 바이트와 비교한다. 5,000개 상태와 깊이 40의 경로 회귀에서 실제 뷰·행동 오류는 CI 실패가 된다. 탐색을 끝내지 못하면 `EXPLORATION_INCOMPLETE`와 방문 범위를 출력한다. 이 실행의 성공은 바이트 일치와 방문한 경로의 오류 부재를 의미한다.

전체 탐색을 요구하는 관문은 아래 명령으로 별도 실행한다. 한도에 도달하면 `unverified`를 보고하고 실패한다. 현재 한도로 남는 도달 범위가 전체 전환 승인에 충분한지는 전환 결정에서 확인한다.

```sh
npm run build
npm run scenario:compile -- scenario-sources/absence/manifest.yaml scenario-examples/absence-release.json --check --strict --max-states 20000 --max-depth 56
```

과거 이관 회귀는 SHA-256으로 고정한 `0.6.0-candidate.8.1`을 임시 YAML로 가져와 다시 컴파일한다. 이 기준에서 변환 함수를 단계별로 실행하고 기존 의미와 비교한다. 현재 작성 원본의 의도적인 수정은 YAML과 생성 JSON을 함께 갱신하고 현재 콘텐츠 관문에서 검증한다. 과거 회귀는 라이브 버전 포인터 및 이후 콘텐츠 수정에 영향을 받지 않는다. [과거 이관 회귀](../api/src/scenario-authoring/absence-migration.spec.ts)

독립 리뷰 스크립트의 문단·결과·시간·경보 비교를 테스트에 편입했다. 경계값, 분할 구간의 대표값과 나머지 문자열의 대표값을 사용한다. 비교하지 않는 상태 필드는 초기값을 유지한다. 시작·종료 스냅샷을 독립적으로 바꾸므로 일부 조합은 실제 플레이에서 도달하지 않을 수 있다. 대상 조건의 해석을 확장하거나 비교 한도를 넘으면 테스트는 명시적으로 실패한다. 이 검증의 범위는 조합 모델과 선택한 엔진 경로로 한정한다.

6B 회귀에서 문단 조합 1,348개와 결과 조합 120,564개를 비교했다. 결과 조합 중 960개는 양쪽 실행에서 결과 선택 오류가 났으며, 그중 768개가 M1이다. 20,000개 상태 한도의 엄격 탐색은 장면 54/57개, 행동 184/202개, 결과 278/1,595개, 엔딩 5/6개에서 미완료로 끝났다. 정적 미검증 진단 35개를 유지했다.

## 리뷰에서 발견한 경계

- **M1.** `extra_leave_talk/explain_fire` 결과의 `player.fireSource` 가드를 복원했다. `none`, `rumor`, `hearsay`, `witness`, `direct` 외의 값에선 기존과 동일하게 결과를 고르지 못한다. 독립 리뷰에서 후보만 성공했던 768개 조합을 회귀 테스트한다. 변환 규칙은 작성 도구의 모듈에 두고 Phase 2 테스트가 그 모듈을 참조한다.
- **M1 도달성.** 최종 전환 점검에서 두 JSON의 초기값과 결과·시간 사건·자동 기록의 쓰기를 대조했다. `player.fireSource`는 `none`에서 시작하며, 기존 766개와 신규 578개 쓰기는 모두 `rumor`, `hearsay`, `witness`, `direct` 중 고정값을 대입한다. 상위 또는 하위 경로를 건드리는 쓰기도 없으므로 정상 플레이는 다섯 값 안에 머문다. 두 버전의 `explain_fire` 결과 선택을 4,608개 조합에서 다시 비교했으며, 양쪽이 실패한 768개는 전부 합성값 `__other__`에서 나왔다.
- **M2.** 공용홀 대기의 경보 텍스트는 관찰한 사건에서 결과문으로 합성된다. `solo_alarm`의 실제 표시 문장에 같은 문자열을 추가하면 중복 제거로 행동 결과와 이력의 `resultText`가 빈 문자열이 된다. 경보를 결과에서 보여 주려면 도착 지문에 동일 문장을 추가하지 않는다. 지문으로 옮기는 것이 의도적이면 결과와 이력 변화도 함께 검토한다. 테스트는 정상 192개 조합과 중복 문장이 들어간 경우를 확인한다.
