import { describe, expect, it } from 'vitest'
import { makeView } from '../test/fixtures'
import { getSceneArt, getSceneTransition } from './scene-art'

describe('부재중 장면 배경', () => {
  it.each([
    ['normal_exit', 'done', '“아니, 오늘은 여기까지.”\n지수가 마이크를 꽂는다.', 'room'],
    ['outside', 'exit', '남쪽 계단을 내려가 1층 공동 출입구를 지나 밖으로 나온다.', 'stairs'],
    ['escape_hall', 'exit', '내려가려는 순간 아래쪽에서 연기가 보인다. 2층으로 되돌아와 방화문을 닫는다.', 'stairs-smoke'],
    ['shelter7', 'near', '7번 방 문을 두드린다. 손님이 문을 열어 준다. “빨리 들어오세요.”', 'corridor'],
    ['shelter9', 'own', '복도를 지나 9번 방까지 간다. 지수가 문을 열고 나를 먼저 들여보낸다.', 'corridor'],
  ])('%s 장면으로 넘어가는 %s 선택의 결과에 맞는 배경을 표시한다', (currentSceneId, actionId, result, file) => {
    const view = makeView({ scenarioId: 'absence_01', currentSceneId })
    expect(getSceneTransition(view, result, actionId)).toMatchObject({
      art: { file },
      result,
      arrivalDescription: view.sceneDescription,
    })
  })

  it.each([
    ['last_song', 'after_song', 'sing', '마지막 소절까지 부르고 나서야 ‘이용시간이 종료되었습니다.’가 뜬다.\n지수가 웃으며 마이크를 꽂는다.', 'room'],
    ['time_up', 'alarm_room', 'pay', '지수가 천 원을 넣는다. 첫 소절이 끝나고 후렴이 막 시작된다.', 'room'],
    ['friend_tell', 'early_hall', 'explain', '“밖에서 보고 있는 사람이 전화한 거래.” 지수가 일어난다.', 'room'],
    ['alarm_room', 'alarm_hall', 'tell', '“아까 1층 카페에 불이 났다는 말을 들었어.” 지수가 일어나 함께 나온다.', 'room-dark'],
    ['normal_counter', 'early_hall', 'ask', '“1층 카페 쪽이라고 들었어요.”', 'counter'],
    ['normal_exit', 'early_hall', 'ask', '“아래에서 불 났다고 하던데요.”', 'corridor'],
  ])('%s에서 %s로 넘어갈 때 결과는 출발한 곳의 배경에 표시한다', (fromSceneId, currentSceneId, actionId, result, file) => {
    const view = makeView({ scenarioId: 'absence_01', currentSceneId })
    expect(getSceneTransition(view, result, actionId, fromSceneId)).toMatchObject({
      art: { file }, description: '', result, arrivalDescription: view.sceneDescription,
    })
  })

  it('방에서 바로 알리면 복도를 거쳐 공용홀에 닿는다', () => {
    const view = makeView({ scenarioId: 'absence_01', currentSceneId: 'stair_door' })
    const result = '그냥 가방을 든다.\n방을 나와 문을 닫자 반주가 작아진다.\n둘이 복도를 지나 공용홀로 간다.'
    expect(getSceneTransition(view, result, 'tell_now', 'room_call')).toMatchObject({
      art: { file: 'room' },
      result: '그냥 가방을 든다.',
      passage: { art: { file: 'corridor' }, result: '방을 나와 문을 닫자 반주가 작아진다.\n둘이 복도를 지나 공용홀로 간다.' },
    })
  })

  it('같은 배경이거나 도착한 곳에서 벌어지는 결과에는 전환을 넣지 않는다', () => {
    const exposure = makeView({ scenarioId: 'absence_01', currentSceneId: 'exposure' })
    expect(getSceneTransition(exposure, '문을 열자 복도에 연기가 퍼져 있다.', 'risk', 'wait9')).toBeUndefined()
    const room = makeView({ scenarioId: 'absence_01', currentSceneId: 'sing_loop' })
    expect(getSceneTransition(room, '9번 방으로 돌아온다.', 'back', 'bath')).toBeUndefined()
    expect(getSceneTransition(room, '9번 방으로 돌아온다.', 'back', 'room_return')).toBeUndefined()
    const timeUp = makeView({ scenarioId: 'absence_01', currentSceneId: 'time_up' })
    expect(getSceneTransition(timeUp, '노래방 출입문을 지나 9번 방으로 돌아온다.\n지수가 마이크를 꽂는다.', 'back', 'staff_notice')).toBeUndefined()
  })

  it('공용홀과 카운터에서 나눈 대화는 그곳의 배경에 표시한다', () => {
    const counter = makeView({ scenarioId: 'absence_01', currentSceneId: 'door_entry' })
    expect(getSceneTransition(counter, '“아, PC방 쪽 계단? 반대쪽은 열려 있어. 그쪽으로 와.”\n지수와 노래방에 들어가 카운터 앞에 선다.', 'watch', 'arrival_hall')).toMatchObject({
      art: { file: 'junction' },
      result: '“아, PC방 쪽 계단? 반대쪽은 열려 있어. 그쪽으로 와.”',
      arrivalResult: '지수와 노래방에 들어가 카운터 앞에 선다.',
    })
    const room = makeView({ scenarioId: 'absence_01', currentSceneId: 'room_call' })
    expect(getSceneTransition(room, '고맙다고 말하고 9번 방으로 간다.', 'ask_exit', 'phone_call')?.art.file).toBe('junction')
    expect(getSceneTransition(room, '직원이 카운터에 ‘잠시 자리 비움’ 팻말을 세우고 나간다. 9번 방으로 간다.', 'tell_staff', 'phone_call')?.art.file).toBe('counter')
  })

  it('인도에서는 카페 연기를 직접 본 시점에 화재 외관을 표시한다', () => {
    const view = makeView({ scenarioId: 'absence_01', currentSceneId: 'outside', knownFacts: [] })
    expect(getSceneArt(view)?.file).toBe('entrance')
    expect(getSceneArt({ ...view, knownFacts: ['1층 카페에서 연기를 직접 보았다.'] })?.file).toBe('exterior')
  })

  it('엘리베이터로 바로 나가는 경로에 계단 컷을 끼우지 않는다', () => {
    const view = makeView({ scenarioId: 'absence_01', currentSceneId: 'outside' })
    expect(getSceneTransition(view, '1층에서 내려 공동 출입구를 지나 건물 밖으로 나온다.', 'ride')).toBeUndefined()
  })
})
