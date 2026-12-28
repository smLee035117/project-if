import type { PlayViewV2 } from '../types/play'

const northDoor = {
  file: 'north-door', location: '2층 · 북쪽 계단문', alt: '닫힌 회색 북쪽 계단문과 초록색 비상구 표지',
} as const
const northDoorNotice = {
  ...northDoor, file: 'north-door-notice', alt: '문 고장 안내문이 붙은 북쪽 계단문',
} as const
const smokyArt = {
  'smoky-hall': { file: 'hall-smoke', location: '2층 · 공용홀', alt: '계단문 주변에 옅은 연기가 남은 공용홀' },
  'smoky-stairs': { file: 'stairs-smoke', location: '2층 · 남쪽 계단', alt: '아래에서 연기가 올라와 흐려진 계단실' },
  'smoky-corridor': { file: 'corridor-smoke', location: '2층 · 노래방 복도', alt: '연기가 들어와 시야가 흐려진 노래방 복도' },
} as const

const entrance = { file: 'entrance', location: '건물 앞', alt: '새벽의 상가 입구' } as const
const corridor = { file: 'corridor', location: '2층 · 노래방 복도', alt: '노래방 객실 앞 복도' } as const

const artwork = {
  entrance,
  streetExit: { ...entrance, location: '건물 밖 · 인도' },
  junction: { file: 'junction', location: '2층 · 공용홀', alt: '마주 보는 코인노래방과 PC방 입구' },
  hall: { file: 'hall', location: '2층 · 공용홀', alt: '화장실과 계단문, 엘리베이터가 있는 공용홀' },
  counter: { file: 'counter', location: '2층 · 카운터', alt: '코인노래방 카운터와 키오스크' },
  room: { file: 'room', location: '2층 · 9번 방', alt: '반주기와 청회색 문이 있는 노래방' },
  darkRoom: { file: 'room-dark', location: '2층 · 9번 방', alt: '불이 꺼진 노래방' },
  room7: { file: 'room7', location: '2층 · 7번 방', alt: '반주기가 꺼진 노래방 7번 방' },
  corridor,
  room7Door: { ...corridor, location: '2층 · 7번 방 앞' },
  stairs: { file: 'stairs', location: '2층 · 남쪽 계단 입구', alt: '방화문 너머로 이어지는 계단' },
  exterior: { file: 'exterior', location: '건물 밖 · 인도', alt: '어두운 인도에서 바라본 상가' },
} as const

const groups: Record<keyof typeof artwork, string[]> = {
  entrance: ['building_entry'],
  junction: [
    'arrival_hall', 'errand_hall', 'rumor', 'rumor_asked', 'phone_call',
    'info', 'info_result', 'last_hall', 'after_song', 'witness_info',
  ],
  hall: [
    'bath_approach', 'bath', 'post_bath_check', 'lift_lobby', 'early_hall',
    'escape_hall', 'stair_door', 'exit_info', 'split_check', 'solo_hall', 'solo_alarm', 'injury',
  ],
  counter: [
    'door_entry', 'service', 'normal_counter', 'staff_notice', 'alarm_hall',
    'counter_reply', 'counter_refund', 'late_hall',
  ],
  room: [
    'room_first', 'break', 'room_call', 'room_return', 'friend_tell', 'persuade',
    'sing_loop', 'last_song', 'extra_leave_talk', 'time_up', 'solo_return',
  ],
  darkRoom: ['alarm_room', 'staff_knock', 'room_delay', 'shelter9', 'check9', 'missed9', 'wait9', 'rescue9'],
  room7: ['shelter7', 'check7', 'missed7', 'wait7', 'rescue7'],
  corridor: ['normal_exit'],
  room7Door: ['seen7'],
  stairs: ['south'],
  streetExit: ['street_exit'],
  exterior: ['outside', 'outside_staff', 'outside_refund', 'reunion'],
}

const groupByScene = new Map(
  (Object.keys(groups) as (keyof typeof artwork)[]).flatMap(
    (key) => groups[key].map((scene) => [scene, key] as const),
  ),
)
const byScene = new Map([...groupByScene].map(([scene, key]) => [scene, artwork[key]] as const))

// Results that leave these places are spoken or acted out before the move,
// so they stay on the place they started from.
const departureGroups = new Set<keyof typeof artwork>(['room', 'darkRoom', 'counter', 'corridor'])

// Compatibility for the previously published API while the new variant is rolled out.
export function showsNorthDoorNotice(view: PlayViewV2, result?: string | null) {
  return view.scenarioId === 'absence_01' && (
    (view.currentSceneId === 'north' && view.sceneDescription.includes('‘문 고장 — 반대편 계단 이용’ 안내문'))
    || result?.includes('‘문 고장 — 반대편 계단 이용’이라는 안내문을 붙인다.') === true
    || result?.includes('직원이 문을 확인하고 안내문을 붙인다.') === true
  )
}

export function getSceneArt(view: PlayViewV2, noticeSeen = false) {
  if (view.scenarioId !== 'absence_01') return
  if (view.currentSceneId === 'north' || view.currentSceneId === 'door_mid') {
    const showNotice = view.sceneArtVariant === undefined
      ? noticeSeen || showsNorthDoorNotice(view)
      : view.sceneArtVariant === 'north-door-notice'
    return showNotice ? northDoorNotice : northDoor
  }
  const variant = view.sceneArtVariant
  if (variant === 'smoky-hall' || variant === 'smoky-stairs' || variant === 'smoky-corridor') {
    return smokyArt[variant]
  }
  // The running API may predate the art variants. In those views, use visible scene details.
  const { currentSceneId, sceneDescription } = view
  if (currentSceneId === 'outside' && !view.knownFacts.includes('1층 카페에서 연기를 직접 보았다.')) {
    return artwork.streetExit
  }
  if (currentSceneId === 'exposure') {
    return /계단 안은|계단.{0,20}연기/u.test(sceneDescription)
      ? smokyArt['smoky-stairs']
      : smokyArt['smoky-corridor']
  }
  if (currentSceneId === 'south' && /계단 아래쪽에서 짙은 연기/u.test(sceneDescription)) {
    return smokyArt['smoky-stairs']
  }
  if ((currentSceneId === 'escape_hall' || currentSceneId === 'injury') && /옅은 연기가 (퍼져|공용홀에 남아)/u.test(sceneDescription)) {
    return smokyArt['smoky-hall']
  }
  return byScene.get(view.currentSceneId)
}

interface SceneTransition {
  art: NonNullable<ReturnType<typeof getSceneArt>>
  description: string
  result: string | null
  arrivalDescription: string
  arrivalResult?: string
  // A place walked through between the two, shown as its own step.
  passage?: { art: NonNullable<ReturnType<typeof getSceneArt>>; result: string }
}

export function getSceneTransition(
  view: PlayViewV2,
  result: string | null,
  actionId?: string,
  fromSceneId?: string,
): SceneTransition | undefined {
  if (view.scenarioId !== 'absence_01') return

  const { currentSceneId, sceneDescription } = view
  const departure = { description: '', result, arrivalDescription: sceneDescription }

  if (currentSceneId === 'street_exit') {
    const paragraphs = sceneDescription.split('\n\n')
    const arrival = paragraphs.findIndex((paragraph) => paragraph.startsWith('공동 출입구를 지나 밖으로 나온다.'))
    if (arrival > 0) {
      return {
        ...departure,
        art: artwork.stairs,
        description: paragraphs.slice(0, arrival).join('\n\n'),
        arrivalDescription: paragraphs.slice(arrival).join('\n\n'),
      }
    }
  }

  if (!result) return

  if (currentSceneId === 'stair_door') {
    if (actionId === 'tell_now') {
      const corridorStart = result.indexOf('\n방을 나와')
      if (corridorStart < 0) return { ...departure, art: artwork.room }
      return {
        ...departure,
        art: artwork.room,
        result: result.slice(0, corridorStart),
        passage: { art: artwork.corridor, result: result.slice(corridorStart).trimStart() },
      }
    }

    if (actionId === 'tell_later') {
      const hallStart = result.indexOf('\n공용홀로 나오자')
      if (hallStart > 0) {
        const before = result.slice(0, hallStart).trimEnd()
        const leaving = '전주가 나오는 방을 두고 나온다.'
        const walks = before.endsWith(leaving)
        return {
          ...departure,
          art: artwork.room,
          result: walks ? before.slice(0, -leaving.length).trimEnd() : before,
          passage: walks ? { art: artwork.corridor, result: leaving } : undefined,
          arrivalResult: result.slice(hallStart).trimStart(),
        }
      }
    }
  }

  if (currentSceneId === 'normal_exit' && /마이크를 (내려놓|꽂)/u.test(result)) {
    return { ...departure, art: artwork.room }
  }

  if (actionId === 'exit') {
    if (currentSceneId === 'outside' && result.includes('남쪽 계단을 내려가')) {
      return { ...departure, art: artwork.stairs }
    }
    if (currentSceneId === 'escape_hall' && result.startsWith('내려가려는 순간 아래쪽에서 연기가 보인다.')) {
      return { ...departure, art: smokyArt['smoky-stairs'] }
    }
  }

  if (currentSceneId === 'shelter7' && actionId === 'near') {
    return { ...departure, art: artwork.room7Door }
  }
  if (currentSceneId === 'shelter9' && actionId === 'own') {
    return { ...departure, art: artwork.corridor }
  }

  if (currentSceneId === 'door_entry' && actionId === 'watch') {
    const counterStart = result.indexOf('\n지수와 노래방에 들어가')
    if (counterStart > 0) {
      return {
        ...departure,
        art: artwork.junction,
        result: result.slice(0, counterStart).trimEnd(),
        arrivalResult: result.slice(counterStart).trimStart(),
      }
    }
  }

  if (currentSceneId === 'room_call') {
    if (actionId === 'ask_exit') return { ...departure, art: artwork.junction }
    if (actionId === 'tell_staff') return { ...departure, art: artwork.counter }
  }

  const fromGroup = fromSceneId === undefined ? undefined : groupByScene.get(fromSceneId)
  if (
    fromGroup && departureGroups.has(fromGroup) && currentSceneId !== 'exposure'
    && !result.includes('9번 방으로 돌아온다')
    && getSceneArt(view)?.file !== artwork[fromGroup].file
  ) {
    return { ...departure, art: artwork[fromGroup] }
  }
}
