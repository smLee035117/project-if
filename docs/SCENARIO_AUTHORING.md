# 시나리오 원본 작성과 검증

사람이 수정하는 원본은 `api/scenario-sources/<시나리오>/`에 둔다. 매니페스트는 상태, 이름 있는 조건, 공통 행동, 시간축, 장면, 엔딩의 파일을 가리킨다. 배열에 나열한 장면과 선택지의 순서는 결과 JSON에도 유지한다. 컴파일러는 이 YAML만 읽고 `ScenarioV2` JSON을 생성한다. 부재중 파일럿은 기존 운영 시나리오와 별도의 예제 ID를 사용한다. [파일럿 매니페스트](../api/scenario-sources/absence-pilot/manifest.yaml) · [실행 JSON](../api/scenario-examples/absence-pilot.json)

## 생성과 재검증

저장소의 `api/`에서 실행한다. Windows PowerShell에서는 `npm` 대신 `npm.cmd`를 사용할 수 있다.

```sh
npm ci
npm run build
npm run scenario:compile -- scenario-sources/absence-pilot/manifest.yaml scenario-examples/absence-pilot.json --strict --explore
npm run scenario:check-pilot
```

원본을 수정한 뒤 다시 컴파일한다. `--check`는 출력 파일을 읽어 UTF-8·LF 기준으로 바이트를 비교한다. CI의 API 테스트도 체크인된 파일럿 JSON을 매번 재컴파일해 비교한다. `--explore`는 생성 JSON을 실제 엔진에 넣고 가용한 행동을 탐색한다. `--strict`는 경로 검증까지 수행하고, 실제 오류 또는 지정 한도에서 탐색을 완료하지 못하면 실패한다. 컴파일·검증 실패 시 출력 파일을 교체하지 않는다.

부재중의 `npm run scenario:check-absence`는 체크인된 생성 예제 `scenario-examples/absence-release.json`과 바이트를 비교하고 5,000개 상태·깊이 40 한도로 탐색한다. CI도 같은 명령을 사용한다. 버전별 배포 JSON을 등록하거나 공개 포인터를 바꿀 때는 [콘텐츠 전환 절차](ABSENCE_PHASE6_RELEASE.md)를 따른다.

## 원본 문법

| 작성할 내용 | 원본의 표현 |
| --- | --- |
| 조건 재사용 | 조건 파일에 이름을 붙인 뒤 `when: [regular]`로 참조한다. `AND`, `OR`, `NOT` 안에서도 이름을 참조할 수 있다. |
| 행동 재사용 | `use: leave`로 공통 행동을 배치한다. `id`와 `text`는 배치 값으로 교체한다. `when`은 조건을 추가하고, `replaceWhen`은 가용 조건 전체를 교체한다. |
| 결과 목록 재사용 | `files.outcomeSets`에 이름 있는 결과 배열을 작성한다. `outcomes: ask_counter_about_fire`는 배열 전체를 사용하고, 목록 안의 `- use: regular_exit`는 해당 위치에 결과 묶음을 펼친다. |
| 문단 조합 | 장면·엔딩의 `fragments`에 `text`와 선택적 `when`을 작성한다. 별도 간격은 `extraParagraphBreak: true`로 지정한다. |
| 조건부 효과 | 효과에 `when`을 둔다. 행동 수준의 `effects`는 각 결과의 고유 효과 앞에 순서대로 펼친다. |
| 소요시간 | 고정값은 `duration: 0.25`, 동적 목표는 `duration: { until: [...] }`를 사용한다. |
| 자동 기록·사건 서술 | 매니페스트의 `autoTrack`으로 기록 필드를 지정한다. 사건의 `narration.when`과 결과의 `narrateEvents`를 모두 작성한다. |
| 결과와 전이 | `text`는 결과문으로, `goto` 또는 `end`는 전이로 컴파일한다. 전이가 생략되면 `STAY`다. |

조건과 효과는 엔진의 명시적 `path`·`op`·`value` 또는 값 참조 형식을 사용한다. 기존 장면과 엔딩의 `narratives`도 작성할 수 있다. 미사용 공통 행동과 이름 있는 조건은 경고한다. 모든 정의의 작성 문법과 이름 참조 및 순환을 검사하고, 상태 접근과 같은 문맥 제약은 정의가 사용된 곳에서 Validator로 검사한다. [장면 예제](../api/scenario-sources/absence-pilot/scenes/sing-loop.yaml) · [공통 행동 예제](../api/scenario-sources/absence-pilot/actions.yaml)

### 배치의 가용 조건과 결과

`use` 배치의 `when`은 공통 조건 뒤에 이어 붙인다. 공통 조건과 배치 조건이 모두 참이어야 행동을 사용할 수 있다. `replaceWhen`이 있으면 배치 목록 전체가 가용 조건이 되며, `replaceWhen: []`는 가용 조건을 없앤다. 생략 시 공통 조건을 사용한다. 두 키를 한 배치에 함께 쓰면 오류가 난다. 일반 행동의 `when`은 해당 행동의 전체 조건이다.

```yaml
actions:
  - use: leave
    when: [heard_alarm]
  - use: leave
    id: leave_during_service
    replaceWhen: [service]
```

결과 목록 안에서는 `use` 항목과 인라인 결과를 섞어 쓸 수 있다. 공통 결과 정의 안에서도 같은 방식으로 묶음을 조합한다. 컴파일러는 참조 위치에서 각 결과를 선언 순서대로 펼친다. 순환 참조, `use` 항목의 부분 수정, 공통 결과를 사용하는 행동에 선언한 행동 수준 `effects`는 오류로 처리한다. 전개된 결과의 선택 규칙은 기존과 동일하게 정확히 하나의 결과가 적용되어야 한다.

```yaml
outcomes:
  - use: regular_exit
  - text: "추가 이용을 마치고 밖으로 나온다."
    when: [service]
    end: E_LEFT
```

`regular_exit`에는 일반 이용에서만 적용되는 결과를 넣는다. 다른 장면에서 일부만 공유해야 한다면, 함께 수정할 결과를 별도 묶음에 두고 나머지를 각 배치에 작성한다. [부재중 안내 데스크 장면](../api/scenario-sources/absence/scenes/normal_counter.yaml) · [공통 결과 목록](../api/scenario-sources/absence/outcome-sets.yaml)

### 이름과 참조 범위

새 조건에는 장면에서 그 조건이 나타내는 상태나 편집 의도가 드러나는 이름을 붙인다. 예를 들어 `exposure_started_in_room_or_stairs`는 노출이 시작된 위치를 표현한다. 표현식이 같아도 서로 다른 사건이나 수정 이유를 가진 조건은 별도로 둔다. 함께 수정할 의도가 있는 정의를 공유하고, 값을 바꾸기 전에 참조 보고서를 확인한다.

```sh
npm run scenario:impact -- scenario-sources/absence/manifest.yaml condition exposure_started_in_room_or_stairs
npm run scenario:impact -- scenario-sources/absence/manifest.yaml action bath_b2491d6aeb --summary
npm run scenario:impact -- scenario-sources/absence/manifest.yaml outcomes ask_counter_about_fire
```

보고서는 정의 파일과 줄·열, 영향을 받는 정의의 최단 참조 단계, 실제 배치의 줄·열과 장면·행동 ID, 참조 횟수와 깊이를 JSON으로 출력한다. 교체된 조건은 배치에서 빠지며, 미사용 정의는 정의 목록에만 남을 수 있다. 같은 YAML 위치에서 펼쳐진 동일 참조는 한 번으로 센다. `--summary`로 전체 개수만 볼 수 있다. 참조 보고서는 수정 시 다시 컴파일되는 범위를 표시한다. 실제 플레이에서 그 분기에 도달하는지는 경로 검증이 판단한다. [대표 장면과 편집 실험](ABSENCE_PHASE6_AUTHORING_REVIEW.md)

파일럿의 일반 이용은 30분에 끝나고 추가 이용은 37분에 경보와 함께 끝난다. 두 경로 모두 북쪽 계단문으로 이어지며, 조건부 문단과 엔딩까지 실제 엔진에서 테스트한다. 공통 행동 파일에서 결과문 한 줄을 수정하면 `sing_loop`와 `north`의 두 배치에 함께 반영된다.

### 콘텐츠 문자열

제목, 위치명, 장면·엔딩 설명, 선택지, 결과문, 문단, 사건 설명·서술, 지식 목록의 텍스트는 한 물리 줄에 작은따옴표나 큰따옴표로 묶거나 리터럴 블록으로 작성한다. 따옴표 안의 공백은 보존한다. 작은따옴표 안의 작은따옴표는 `''`로 쓰고, 큰따옴표 안의 큰따옴표는 `\"`로 쓴다. `"119"`, `"true"`, 해시, 콜론은 따옴표 안에서 문자열이다. 큰따옴표 안의 `\n`, `\r\n`은 해당 줄바꿈 문자를 만든다.

```yaml
text: '  9번 방 #2: "마이크"  '
description: |-
  첫 문장.

  다음 문단.
```

`|-`는 마지막 줄바꿈을 제거하고, `|`는 마지막 줄바꿈 하나를 유지하며, `|+`는 끝의 줄바꿈을 모두 유지한다. 블록의 YAML 들여쓰기를 제외한 공백과 내부 빈 줄은 유지한다. YAML은 블록 내 물리 줄 끝을 LF로 읽는다. CRLF 자체가 필요하면 큰따옴표에서 `\r\n`을 사용한다. 컴파일러는 콘텐츠 필드의 따옴표 없는 입력, 접기 블록 `>` 및 물리적으로 여러 줄에 걸친 따옴표 입력을 거부한다. 조건의 불리언과 소요시간의 숫자 등 구조 필드는 해당 타입의 YAML 값으로 작성한다.

## 오류 읽기

다음 의도적 오류 예제는 장면 파일에서 `heard_alarm`을 `heard_alram`으로 작성했다.

```sh
npm run scenario:compile -- scenario-sources/absence-pilot/manifest.error-example.yaml scenario-examples/error-example.json
```

```text
…/diagnostics/north.yaml:4:12 [CONDITION_REFERENCE] 정의되지 않은 조건 heard_alram
```

컴파일러는 원본 파일의 줄과 열을 표시한다. 공통 정의에서 문맥 오류가 나면 해당 배치 또는 참조 위치와 문제가 있는 정의 위치를 함께 표시한다. 가능한 경우 장면 ID, 행동 ID, 참조 이름과 필드 경로를 포함한다. 오류가 여러 배치에 공통이면 Validator가 최초로 만난 오류를 보고하며, 참조 위치는 그 배치를 가리킨다. 쓰기 충돌 진단에는 두 효과의 원본 위치가 함께 나온다.

| 검증 | 확인하는 범위 |
| --- | --- |
| 컴파일과 런타임 Validator | 파일·키·참조·타입·공통 정의 순환·전이·낭독 사건 ID 및 자동 기록 경로의 충돌을 검증한다. |
| 정적 검사 | 조건 그룹과 불리언 동등·부등 비교를 최대 10개 축에서 검사한다. `fragments` 문단, 동적 목표의 개수, 동일 상태 경로의 조건부 동시 쓰기를 검사한다. |
| 경로 검증 | 초기 상태에서 실제 뷰 생성과 행동 실행을 사용한다. 같은 장면·시간·상태·사건 진행으로 돌아온 경로는 한 번 탐색한다. 실제 오류가 나면 초기 상태부터의 행동 경로를 보고한다. |

`confirmed`는 파서·Validator·실제 플레이가 확인한 오류다. `potential`은 정적 모델이 찾은 조합이며, 그 조합의 도달 가능성은 별도로 확인해야 한다. 수치·문자열 비교, 모델 범위를 벗어난 규칙과 탐색 중단은 미검증(`unverified`)으로 표시한다. 탐색에서 오류가 나오지 않아도 잠재 진단은 그대로 남는다. 기존 `narratives`와 결과의 선택 규칙은 실제 탐색이 방문한 위치에서 검사한다. 엔딩에서 일치하는 서술이 없으면 기존 기본 설명을 사용한다.

`--max-states`와 `--max-depth`는 기본값 256과 16을 변경한다. 깊이 0은 초기 뷰만 검증한다. 요약에는 탐색 완료 여부(`truncated`), 걸린 한도(`limitsHit`), 장면·행동·결과·엔딩별 확인 개수와 정의 총수가 나온다. `--coverage-details`는 확인한 ID와 결과 배열의 0부터 시작하는 인덱스도 출력한다. 행동과 결과는 실행 성공 시 집계하고, 장면과 엔딩은 뷰를 검증했을 때 집계한다. 한도 때문에 후속 상태가 생략되면 그 상태의 장면과 엔딩은 확인 범위에서 빠질 수 있다. 탐색 완료는 사용한 상태 모델과 초기 상태에 대한 결과다. [단계별 검증 계약](SCENARIO_AUTHORING_VERIFICATION.md)

## 기존 ScenarioV2를 무손실로 가져오기

`<새 임시 경로>`에는 아직 존재하지 않는 디렉터리를 지정한다. Windows에서도 `npm.cmd`로 같은 명령을 실행할 수 있다.

```sh
npm run scenario:import -- ../data/absence_01.json <새 임시 경로>
npm run scenario:compile -- <새 임시 경로>/manifest.yaml <임시 결과 JSON> --explore --max-states 5000 --max-depth 40
```

가져오기는 운영 JSON을 읽어 상태·장면·엔딩과 시간 데이터를 YAML 파일로 분리한다. `format: scenario-v2-lossless` 매니페스트는 기존 런타임 필드를 그대로 표현한다. 가져오기는 생성한 원본을 즉시 재컴파일하고 객체 키 순서를 제외한 전체 구조를 비교한다. 배열 순서, 문자열과 개행, 자료형, 필드 존재 여부가 다르면 처음 다른 경로와 함께 실패한다. Phase 6에서 중복을 줄이거나 엔진 기능을 적용한 뒤에는 변경 전후 경로의 뷰, 시간, 상태, 사건과 행동 이력을 별도로 검증한다.
