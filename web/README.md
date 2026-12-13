# Project IF Web

React, TypeScript, Vite 기반의 V2 플레이 화면입니다. 공개 시나리오를 고르고 새로 시작하거나 기존 플레이를 이어갈 수 있습니다. 진행 화면은 서버가 반환하는 장면, 선택지, 행동 결과를 표시하고, 종료 화면은 엔딩과 행동 이력을 보여 줍니다.

## 실행

[루트 실행 절차](../README.md#로컬-실행)로 API를 `localhost:3000`에 시작한 뒤 `web/`에서 실행합니다. 검증 환경은 Node.js 26입니다.

```sh
npm ci
npm run dev
```

`http://localhost:5173`을 엽니다. [Vite 설정](vite.config.ts)은 상대 경로 `/v2` 요청을 `http://localhost:3000`에 전달합니다. 브라우저는 동일 출처로 요청하고 게스트 쿠키를 전송합니다. API가 발급하는 `HttpOnly` 쿠키는 브라우저가 관리합니다.

배포 시에는 빌드한 `dist/`를 제공하고, 같은 출처의 `/v2`를 API로 연결하며 `/plays/:playId` 직접 접근이 SPA로 이어지게 구성해야 합니다. `npm run preview`는 빌드 산출물을 확인하는 명령입니다. dev 서버의 API 프록시는 별도의 배포 설정을 대신하지 않습니다. [프런트엔드 배포 체크리스트](../docs/FRONTEND_RELEASE_CHECKLIST.md)

## 화면과 책임

| 위치 | 역할 |
| --- | --- |
| `src/pages/ScenarioListPage.tsx` | 공개 목록, 활성 플레이 조회, 시작·이어하기·기존 플레이 포기 후 재시작 |
| `src/pages/PlayPage.tsx`, `src/components/EndingView.tsx` | 브라우저 경로 `/plays/:playId`에서 장면, 선택지, 결과, 엔딩과 이력 표시 |
| `src/features/scenario-entry.ts`, `src/features/play-session.ts` | 시작 충돌 처리, 행동·포기 실패 후 저장 상태 재조회 |
| `src/api/`, `src/types/play.ts` | 상대 경로 V2 API 요청, HTTP 오류와 공개 뷰 타입 |

행동과 포기는 화면이 받은 `view.version`을 `expectedVersion`으로 보냅니다. 충돌·서버 오류·통신 실패 뒤에는 최신 뷰를 조회하고 사용자가 다시 선택할 수 있게 합니다. 상태 전이와 결과 판정은 서버에서 처리합니다. [V2 API 계약](../docs/API_CONTRACT_V2.md#프론트엔드-오류-처리와-재시작)

## 검증

```sh
npm test
npm run build
```

Vitest와 React Testing Library로 HTTP 래퍼, 진입·이어하기, 플레이 상태 재조회, 화면 렌더링을 검사합니다. 빌드는 TypeScript 검사와 Vite 번들 생성을 수행합니다. 두 명령은 GitHub Actions에서도 실행합니다. 실제 Edge에서 두 공개 작품의 진입·행동·엔딩, 부재중 이어하기, 포기 후 재시작을 확인했습니다. [최종 통합 검증](../README.md#자동-검증과-최종-통합-결과)
