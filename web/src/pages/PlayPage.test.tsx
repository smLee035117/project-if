
/* @vitest-environment jsdom */

import '@testing-library/jest-dom/vitest'

import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest'

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react'

import userEvent from '@testing-library/user-event'

import {
  MemoryRouter,
  Routes,
  Route,
} from 'react-router-dom'

import PlayPage from './PlayPage'
import indexCss from '../index.css?raw'
import { getPlay } from '../api/plays'
import { ApiError } from '../api/http'

import {
  executeAction,
  abandonPlay,
} from '../features/play-session'

import type { PlayUpdate } from '../features/play-session'

import {
  makeView,
  PLAY_ID,
} from '../test/fixtures'

vi.mock('../api/plays', () => ({
  getPlay: vi.fn(),
}))

vi.mock('../features/play-session', () => ({
  executeAction: vi.fn(),
  abandonPlay: vi.fn(),
}))

function renderPlayPage() {
  return render(
    <MemoryRouter initialEntries={[`/plays/${PLAY_ID}`]}>
      <Routes>
        <Route
          path="/plays/:playId"
          element={<PlayPage />}
        />
        <Route path="/" element={<p>시나리오 목록</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

describe('PlayPage', () => {
  beforeEach(() => {
    vi.resetAllMocks()
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it('플레이 조회 중 로딩 화면을 표시한다', async () => {
    let resolveView!: (value: ReturnType<typeof makeView>) => void

    vi.mocked(getPlay).mockReturnValue(
      new Promise((resolve) => {
        resolveView = resolve
      }),
    )

    renderPlayPage()

    expect(
      screen.getByText('플레이를 불러오는 중입니다.'),
    ).toBeInTheDocument()

    await act(async () => {
      resolveView(makeView())
    })

    expect(
      screen.getByText('초기 사무실 장면'),
    ).toBeInTheDocument()
  })

  it('실행 가능한 선택지만 표시한다', async () => {
    vi.mocked(getPlay).mockResolvedValue(
      makeView({
        actions: [
          {
            id: 'AVAILABLE',
            text: '가능한 행동',
            available: true,
          },
          {
            id: 'UNAVAILABLE',
            text: '불가능한 행동',
            available: false,
          },
        ],
      }),
    )

    renderPlayPage()

    expect(
      await screen.findByRole('button', {
        name: '가능한 행동',
      }),
    ).toBeInTheDocument()

    expect(
      screen.queryByRole('button', {
        name: '불가능한 행동',
      }),
    ).not.toBeInTheDocument()
  })

  it('배경을 불러오지 못하면 사진을 숨기고 선택지를 바로 사용할 수 있다', async () => {
    vi.mocked(getPlay).mockResolvedValue(makeView({
      scenarioId: 'absence_01',
      currentSceneId: 'building_entry',
      sceneDescription: '건물 앞에 선다.',
    }))

    renderPlayPage()
    const photo = await screen.findByAltText('새벽의 상가 입구')
    fireEvent.error(photo)

    expect(photo).not.toBeInTheDocument()
    expect(screen.getByText('건물 앞에 선다.')).toBeVisible()
    expect(screen.getByRole('button', { name: '바로 퇴근한다' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: '배경만 보기' })).not.toBeInTheDocument()
  })

  it('9번 방에서 계단을 거쳐 나갈 때 지문과 함께 배경을 바꾼다', async () => {
    const user = userEvent.setup()
    const hallDescription = '남쪽 계단문 앞에서 지수가 멈춘다.'
    const stairsDescription = '남쪽 계단을 내려간다.'
    const streetDescription = '공동 출입구를 지나 밖으로 나온다. 새벽 공기가 차다.'
    const roomResult = '지수가 마이크를 내려놓고 외투를 집는다.'
    const stairsResult = '문을 조금 연다. 아래 계단참까지 훤히 보인다.'
    vi.mocked(getPlay).mockResolvedValue(makeView({
      scenarioId: 'absence_01',
      currentSceneId: 'room_call',
      actions: [{ id: 'tell_now', text: '1층 카페에 불이 났대.', available: true }],
    }))
    vi.mocked(executeAction)
      .mockResolvedValueOnce({
        view: makeView({
          scenarioId: 'absence_01', version: 1, currentSceneId: 'stair_door',
          sceneDescription: hallDescription,
          actions: [{ id: 'look_first', text: '문부터 열어 보자.', available: true }],
        }),
        resultText: roomResult,
        notice: null,
      })
      .mockResolvedValueOnce({
        view: makeView({
          scenarioId: 'absence_01', version: 2, currentSceneId: 'street_exit',
          sceneDescription: `${stairsDescription}\n\n${streetDescription}`,
          actions: [{ id: 'cross', text: '지수와 길 건너로 간다.', available: true }],
        }),
        resultText: stairsResult,
        notice: null,
      })

    async function showPhoto(alt: string, file: string) {
      const photo = await screen.findByAltText(alt)
      expect(photo).toHaveAttribute('src', `/scenarios/absence_01/${file}.jpg`)
      vi.useFakeTimers()
      try {
        fireEvent.load(photo)
        await act(() => vi.advanceTimersByTimeAsync(1100))
      } finally {
        vi.useRealTimers()
      }
      return photo
    }

    renderPlayPage()
    const roomPhoto = await showPhoto('반주기와 청회색 문이 있는 노래방', 'room')
    await user.click(screen.getByRole('button', { name: '1층 카페에 불이 났대.' }))
    expect(await screen.findByText(roomResult)).toBeVisible()
    expect(roomPhoto).toBeVisible()
    expect(screen.queryByText(hallDescription)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '계속' }))
    await showPhoto('화장실과 계단문, 엘리베이터가 있는 공용홀', 'hall')
    expect(screen.getByText(hallDescription)).toBeVisible()
    expect(screen.queryByText(roomResult)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '문부터 열어 보자.' }))
    const stairsPhoto = await screen.findByAltText('방화문 너머로 이어지는 계단')
    expect(stairsPhoto).toHaveAttribute('src', '/scenarios/absence_01/stairs.jpg')
    fireEvent.error(stairsPhoto)
    expect(screen.getByText(stairsResult)).toBeVisible()
    expect(screen.getByText(stairsDescription)).toBeVisible()
    expect(screen.queryByText(streetDescription)).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '지수와 길 건너로 간다.' })).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '계속' }))
    await showPhoto('새벽의 상가 입구', 'entrance')
    expect(screen.getByText('건물 밖 · 인도')).toBeVisible()
    expect(screen.getByText(streetDescription)).toBeVisible()
    expect(screen.queryByText(stairsResult)).not.toBeInTheDocument()
    expect(screen.queryByText(stairsDescription)).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '지수와 길 건너로 간다.' })).toBeEnabled()
    expect(vi.mocked(executeAction).mock.calls).toEqual([
      [PLAY_ID, 'tell_now', 0],
      [PLAY_ID, 'look_first', 1],
    ])
  })

  it('나가면서 알리는 분기에서 9번 방과 공용홀의 대사를 나눠 보여준다', async () => {
    const user = userEvent.setup()
    const roomLine = '“아직 시간 남았는데?”'
    const leavingLine = '전주가 나오는 방을 두고 나온다.'
    const hallLine = '공용홀로 나오자 PC방에서 사람들이 나온다.'
    const actionText = '“가방 들어. 나가면서 말할게.”'
    vi.mocked(getPlay).mockResolvedValue(makeView({
      scenarioId: 'absence_01', currentSceneId: 'room_call',
      actions: [{ id: 'tell_later', text: actionText, available: true }],
    }))
    vi.mocked(executeAction).mockResolvedValue({
      view: makeView({
        scenarioId: 'absence_01', version: 1, currentSceneId: 'stair_door',
        sceneDescription: '남쪽 계단문 앞에서 지수가 멈춘다.',
      }),
      resultText: `${roomLine} ${leavingLine}\n${hallLine}`,
      notice: null,
    })

    renderPlayPage()
    fireEvent.error(await screen.findByAltText('반주기와 청회색 문이 있는 노래방'))
    await user.click(screen.getByRole('button', { name: actionText }))
    expect(await screen.findByText(roomLine)).toBeVisible()
    expect(screen.queryByText(hallLine)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '계속' }))
    fireEvent.error(await screen.findByAltText('노래방 객실 앞 복도'))
    expect(screen.getByText(leavingLine)).toBeVisible()
    expect(screen.queryByText(roomLine)).not.toBeInTheDocument()
    expect(screen.queryByText(hallLine)).not.toBeInTheDocument()

    await user.click(screen.getByRole('button', { name: '계속' }))
    fireEvent.error(await screen.findByAltText('화장실과 계단문, 엘리베이터가 있는 공용홀'))
    expect(screen.getByText(hallLine)).toBeVisible()
    expect(screen.queryByText(roomLine)).not.toBeInTheDocument()
    expect(executeAction).toHaveBeenCalledExactlyOnceWith(PLAY_ID, 'tell_later', 0)
  })

  it('글로만 읽기를 고르면 사진과 계속 단계 없이 이어서 읽고, 다시 열어도 유지한다', async () => {
    const user = userEvent.setup()
    const roomLine = '“아직 시간 남았는데?”'
    const hallLine = '공용홀로 나오자 PC방에서 사람들이 나온다.'
    const hallDescription = '남쪽 계단문 앞에서 지수가 멈춘다.'
    const actionText = '“가방 들어. 나가면서 말할게.”'
    vi.mocked(getPlay).mockResolvedValue(makeView({
      scenarioId: 'absence_01', currentSceneId: 'room_call',
      actions: [{ id: 'tell_later', text: actionText, available: true }],
    }))
    vi.mocked(executeAction).mockResolvedValue({
      view: makeView({
        scenarioId: 'absence_01', version: 1, currentSceneId: 'stair_door', sceneDescription: hallDescription,
      }),
      resultText: `${roomLine}\n${hallLine}`,
      notice: null,
    })

    try {
      const { unmount } = renderPlayPage()
      expect(await screen.findByAltText('반주기와 청회색 문이 있는 노래방')).toBeInTheDocument()
      await user.click(screen.getByText('메뉴'))
      await user.click(screen.getByRole('button', { name: '글로만 읽기' }))

      expect(screen.queryByRole('img')).not.toBeInTheDocument()
      expect(screen.getByText('2층 · 9번 방')).toBeVisible()
      await user.click(screen.getByRole('button', { name: actionText }))
      expect(await screen.findByText(hallDescription)).toBeVisible()
      expect(screen.getByText(`${roomLine}\n${hallLine}`, { normalizer: (text) => text })).toBeVisible()
      expect(screen.queryByRole('button', { name: '계속' })).not.toBeInTheDocument()
      expect(screen.queryByRole('img')).not.toBeInTheDocument()

      unmount()
      renderPlayPage()
      expect(await screen.findByText('2층 · 9번 방')).toBeVisible()
      expect(screen.queryByRole('img')).not.toBeInTheDocument()
      await user.click(screen.getByText('메뉴'))
      await user.click(screen.getByRole('button', { name: '사진과 함께 읽기' }))
      expect(await screen.findByAltText('반주기와 청회색 문이 있는 노래방')).toBeInTheDocument()
      expect(window.localStorage.getItem('project-if:scene-photos')).toBe('on')
    } finally {
      window.localStorage.clear()
    }
  })

  it('데이터 절약 모드에서는 글로만 읽기로 시작하고, 사용자가 고른 값이 우선한다', async () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true }, configurable: true })
    vi.mocked(getPlay).mockResolvedValue(makeView({ scenarioId: 'absence_01', currentSceneId: 'room_call' }))

    try {
      const { unmount, container } = renderPlayPage()
      expect(await screen.findByText('2층 · 9번 방')).toBeVisible()
      expect(screen.queryByRole('img')).not.toBeInTheDocument()
      expect(container.querySelector('.play-paper-ready')).toBeNull()
      unmount()

      window.localStorage.setItem('project-if:scene-photos', 'on')
      renderPlayPage()
      expect(await screen.findByAltText('반주기와 청회색 문이 있는 노래방')).toBeInTheDocument()
    } finally {
      Reflect.deleteProperty(navigator, 'connection')
      window.localStorage.clear()
    }
  })

  it('행동 실행 후 장면과 결과를 갱신하고 내부 상태는 표시하지 않는다', async () => {
    const user = userEvent.setup()

    vi.mocked(getPlay).mockResolvedValue(
      makeView(),
    )

    vi.mocked(executeAction).mockResolvedValue({
      view: makeView({
        version: 1,
        storyTimeMinutes: 1,
        sceneDescription: '6층 복도에 도착했다.',
      }),
      resultText: '사무실에서 나왔다.',
      notice: null,
    })

    renderPlayPage()

    await user.click(
      await screen.findByRole('button', {
        name: '바로 퇴근한다',
      }),
    )

    expect(executeAction).toHaveBeenCalledWith(
      PLAY_ID,
      'LEAVE_NOW',
      0,
    )

    expect(
      await screen.findByText('6층 복도에 도착했다.'),
    ).toBeInTheDocument()

    expect(
      screen.getByText('사무실에서 나왔다.'),
    ).toBeInTheDocument()

    expect(
      screen.queryByText('버전: 1'),
    ).not.toBeInTheDocument()

    expect(
      screen.queryByText('경과 시간: 1분'),
    ).not.toBeInTheDocument()
  })

  it('요청 처리 중 연속 클릭과 다른 행동 실행을 차단한다', async () => {
    vi.mocked(getPlay).mockResolvedValue(
      makeView({
        actions: [
          {
            id: 'ACTION_A',
            text: '행동 A',
            available: true,
          },
          {
            id: 'ACTION_B',
            text: '행동 B',
            available: true,
          },
        ],
      }),
    )

    let resolveUpdate!: (value: PlayUpdate) => void

    vi.mocked(executeAction).mockReturnValue(
      new Promise<PlayUpdate>((resolve) => {
        resolveUpdate = resolve
      }),
    )

    renderPlayPage()

    const first = await screen.findByRole('button', {
      name: '행동 A',
    })

    const second = screen.getByRole('button', {
      name: '행동 B',
    })

    act(() => {
      fireEvent.click(first)
      fireEvent.click(first)
      fireEvent.click(second)
    })

    expect(executeAction).toHaveBeenCalledTimes(1)

    expect(first).toBeDisabled()
    expect(second).toBeDisabled()

    expect(
      screen.getByText('요청을 처리하는 중입니다.'),
    ).toBeInTheDocument()

    await act(async () => {
      resolveUpdate({
        view: makeView({ version: 1 }),
        resultText: '행동 완료',
        notice: null,
      })
    })

    expect(
      screen.getByText('행동 완료'),
    ).toBeInTheDocument()

    expect(
      screen.getByRole('button', {
        name: '바로 퇴근한다',
      }),
    ).toBeEnabled()

    expect(executeAction).toHaveBeenCalledTimes(1)
  })

  it('엔딩과 행동 이력을 표시한다', async () => {
    vi.mocked(getPlay).mockResolvedValue(
      makeView({
        state: 'CLEARED',
        version: 1,
        actions: [],
        ending: {
          id: 'END_TEST',
          title: '안전한 대피',
          description: '건물 밖으로 대피했다.',
        },
        actionHistory: [
          {
            sequence: 1,
            fromSceneId: 'OFFICE_START',
            toSceneId: 'OUTSIDE',
            actionId: 'LEAVE_NOW',
            actionText: '건물 밖으로 이동한다',
            resultText: '안전하게 도착했다.',
            startedAtMinute: 0,
            endedAtMinute: 1,
          },
        ],
      }),
    )

    renderPlayPage()

    expect(
      await screen.findByText('안전한 대피'),
    ).toBeInTheDocument()

    expect(
      screen.getByText('건물 밖으로 대피했다.'),
    ).toBeInTheDocument()

    expect(
      screen.getByText('건물 밖으로 이동한다'),
    ).toBeInTheDocument()

    expect(
      screen.getByText('안전하게 도착했다.'),
    ).toBeInTheDocument()

    expect(
      screen.queryByRole('button', {
        name: '플레이 포기',
      }),
    ).not.toBeInTheDocument()
  })

  it('인증 실패 안내를 표시한다', async () => {
    vi.mocked(getPlay).mockRejectedValue(
      new ApiError(401, null),
    )

    renderPlayPage()

    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent(
      '게스트 세션이 없거나 만료되었습니다.',
    )
  })

  it('만료된 플레이의 안내 화면을 표시한다', async () => {
    vi.mocked(getPlay).mockRejectedValue(
      new ApiError(404, null),
    )

    renderPlayPage()

    expect(
      await screen.findByRole('alert'),
    ).toHaveTextContent(
      '플레이가 만료되었거나 이야기가 업데이트되어 이어할 수 없습니다. 목록에서 새로 시작해 주세요.',
    )
  })

  it('통신 실패 이후 재조회하여 플레이를 복원한다', async () => {
    const user = userEvent.setup()

    vi.mocked(getPlay)
      .mockRejectedValueOnce(
        new TypeError('Network error'),
      )
      .mockResolvedValueOnce(makeView())

    renderPlayPage()

    expect(
      await screen.findByRole('alert'),
    ).toBeInTheDocument()

    await user.click(
      screen.getByRole('button', {
        name: '다시 조회',
      }),
    )

    expect(
      await screen.findByText('초기 사무실 장면'),
    ).toBeInTheDocument()

    expect(
      screen.queryByRole('alert'),
    ).not.toBeInTheDocument()

    expect(getPlay).toHaveBeenCalledTimes(2)
  })

  it('포기 확인 후 종료 화면으로 전환한다', async () => {
    const user = userEvent.setup()

    vi.spyOn(window, 'confirm').mockReturnValue(true)

    vi.mocked(getPlay).mockResolvedValue(makeView())

    vi.mocked(abandonPlay).mockResolvedValue({
      view: makeView({
        state: 'GIVEN_UP',
        version: 1,
        actions: [],
      }),
      resultText: null,
      notice: null,
    })

    renderPlayPage()

    await user.click(await screen.findByText('메뉴'))
    await user.click(
      await screen.findByRole('button', {
        name: '플레이 포기',
      }),
    )

    expect(abandonPlay).toHaveBeenCalledWith(
      PLAY_ID,
      0,
    )

    expect(
      await screen.findByText('플레이를 포기했습니다.'),
    ).toBeInTheDocument()

    expect(
      screen.queryByRole('button', {
        name: '바로 퇴근한다',
      }),
    ).not.toBeInTheDocument()
  })

  it('포기를 취소하면 서버에 요청하지 않는다', async () => {
    const user = userEvent.setup()

    vi.spyOn(window, 'confirm').mockReturnValue(false)

    vi.mocked(getPlay).mockResolvedValue(makeView())

    renderPlayPage()

    await user.click(await screen.findByText('메뉴'))
    await user.click(
      await screen.findByRole('button', {
        name: '플레이 포기',
      }),
    )

    expect(abandonPlay).not.toHaveBeenCalled()

    expect(
      screen.getByRole('button', {
        name: '바로 퇴근한다',
      }),
    ).toBeEnabled()
  })

  describe('시나리오 본문의 줄바꿈', () => {
    let style: HTMLStyleElement

    beforeEach(() => {
      style = document.createElement('style')
      style.textContent = indexCss
      document.head.append(style)
    })

    afterEach(() => {
      style.remove()
    })

    function expectLineBreaksPreserved(text: string) {
      const element = screen.getByText(
        (_, node) => node?.tagName === 'P' && node.textContent === text,
      )

      expect(getComputedStyle(element).whiteSpace).toBe('pre-line')
    }

    it('장면 서술과 행동 결과의 문단 구분을 유지한다', async () => {
      const user = userEvent.setup()

      vi.mocked(getPlay).mockResolvedValue(
        makeView({ sceneDescription: '장면 첫 문단\n\n장면 둘째 문단' }),
      )
      vi.mocked(executeAction).mockResolvedValue({
        view: makeView({
          version: 1,
          sceneDescription: '다음 장면\n\n다음 문단',
        }),
        resultText: '결과 첫 문단\n\n결과 둘째 문단',
        notice: null,
      })

      renderPlayPage()

      await screen.findByRole('region', { name: '지문과 선택지' })
      expectLineBreaksPreserved('장면 첫 문단\n\n장면 둘째 문단')

      await user.click(screen.getByRole('button', { name: '바로 퇴근한다' }))

      await screen.findByText(/결과 첫 문단/)
      expectLineBreaksPreserved('결과 첫 문단\n\n결과 둘째 문단')
      expectLineBreaksPreserved('다음 장면\n\n다음 문단')
    })

    it('엔딩 설명과 행동 이력의 문단 구분을 유지한다', async () => {
      vi.mocked(getPlay).mockResolvedValue(
        makeView({
          state: 'CLEARED',
          ending: {
            id: 'ENDING',
            title: '엔딩',
            description: '엔딩 첫 문단\n\n엔딩 둘째 문단',
          },
          actionHistory: [
            {
              sequence: 1,
              fromSceneId: 'FROM',
              toSceneId: 'TO',
              actionId: 'ACTION',
              actionText: '행동',
              startedAtMinute: 0,
              endedAtMinute: 1,
              resultText: '이력 첫 문단\n\n이력 둘째 문단',
            },
          ],
        }),
      )

      renderPlayPage()

      await screen.findByText('플레이 기록')
      expectLineBreaksPreserved('엔딩 첫 문단\n\n엔딩 둘째 문단')
      expectLineBreaksPreserved('이력 첫 문단\n\n이력 둘째 문단')
    })

    it('엔딩의 플레이 기록은 접힌 채 요약만 보이고, 눌러서 펼칠 수 있다', async () => {
      const user = userEvent.setup()
      vi.mocked(getPlay).mockResolvedValue(makeView({
        state: 'CLEARED',
        storyTimeMinutes: 34,
        ending: { id: 'ENDING', title: '새벽의 귀갓길', description: '엔딩 본문' },
        actionHistory: [{
          sequence: 1, fromSceneId: 'FROM', toSceneId: 'TO', actionId: 'ACTION', actionText: '계단으로 올라간다.',
          startedAtMinute: 0, endedAtMinute: 1, resultText: '',
        }],
      }))

      renderPlayPage()
      const summary = await screen.findByText('플레이 기록')
      const history = summary.closest('details')!
      expect(screen.getByText('행동 1개 · 총 34분')).toBeVisible()
      expect(history).not.toHaveAttribute('open')

      await user.click(summary)
      expect(history).toHaveAttribute('open')
      expect(screen.getByText('계단으로 올라간다.')).toBeVisible()
      expect(screen.getByRole('link', { name: '시나리오 목록으로 돌아가기' })).toHaveAttribute('href', '/')
    })
  })
})
