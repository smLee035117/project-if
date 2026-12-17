import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { validateScenarioV2 } from './scenario-validator-v2.js';
import { createInitialPlayDataV2 } from './play-engine-v2.js';
import { executeActionV2 } from './action-engine-v2.js';
import { buildPlayViewV2 } from './play-view-builder-v2.js';
import type { PlayDataV2 } from './types/play-v2.js';

const raw: unknown = JSON.parse(readFileSync(resolve(process.cwd(), '..', 'data', 'absence_01.json'), 'utf8'));
validateScenarioV2(raw);
const scenario = raw;
const start = () => createInitialPlayDataV2(scenario, 1, 1);
const view = (p: PlayDataV2) => buildPlayViewV2(p, scenario);
const available = (p: PlayDataV2) => view(p).actions.filter(a => a.available);
const ids = (p: PlayDataV2) => available(p).map(a => a.id);
const last = (p: PlayDataV2) => p.actionHistory?.at(-1)?.resultText ?? '';
function walk(actions: string[], p = start()) {
  for (const id of actions) {
    const matches = available(p).filter(a => a.id === id || a.id.startsWith(id + '_'));
    expect(matches, `${p.currentStageId}/${id}`).toHaveLength(1);
    p = executeActionV2(p, scenario, matches[0]!.id).playData;
    view(p);
  }
  return p;
}
const base = ['lift','enter','yes','solo','both','door','report','listen','investigate','hall','more','staff','more','search','new_witness'];
const exposed = ['stairs','enter','yes','solo','stay','wait','wait','leave','south','risk'];
describe('부재중 ScenarioV2 candidate.8.1', () => {
  it('validates native schema and preserves the reported path', () => {
    let p = walk(base);
    expect(p.currentStageId).toBe('info_result');
    expect(ids(p).sort()).toEqual(['back','notify']);
    p = walk(['back'],p);
    expect(p.currentStageId).toBe('room_return');
    expect(p.scenarioState.player.bathDone).toBe(false);
    p = walk(['tell','explain','leave','south','exit'],p);
    expect(p.currentStageId).toBe('outside');
    expect(p.scenarioState.player.seenFire).toBe(true);
    expect(view(p).sceneDescription).toContain('1층 카페에서 연기');
    expect(ids(p)).not.toContain('report_fire');
  });
  it('uses 30 minutes without service and allows ordinary departure before alarm', () => {
    let p=walk(['stairs','enter','no']);
    expect(p.scenarioState.player.limit).toBe(30);
    expect(p.storyTimeMinutes).toBe(0);
    expect(p.scenarioState.world.ignited).toBe(false);
    p=walk(['solo'],p);
    expect(p.storyTimeMinutes).toBe(27.5);
    expect(p.scenarioState.world.ignited).toBe(true);
    p=walk(['stay'],p);
    expect(p.currentStageId).toBe('normal_exit');
    expect(p.storyTimeMinutes).toBe(30);
    expect(p.scenarioState.player.expired).toBe(true);
    expect(p.scenarioState.world.alarm).toBe(false);
    expect(ids(p)).toContain('ask');
    p=walk(['follow','south','exit','go'],p);
    expect(p.endingId).toBe('E_EARLY');
    expect(view(p).ending?.description).toContain('이용시간을 다 쓰고');
  });
  it('uses 60 minutes with service, alarm at 37 and 23 minutes remaining', () => {
    let p=walk(['stairs','enter','yes']);
    expect(p.scenarioState.player.limit).toBe(60);
    expect(p.scenarioState.world.ignited).toBe(false);
    p=walk(['solo','stay'],p);
    expect(p.currentStageId).toBe('alarm_room');
    expect(p.storyTimeMinutes).toBe(37);
    expect(p.scenarioState.player.expired).toBe(false);
    expect(p.scenarioState.world.alarm).toBe(true);
    expect(view(p).sceneDescription).toContain('23:00');
  });
  it('hears a phone conversation without seeing the person behind the door and reports only at the counter',()=>{
    let p=walk(['stairs']);
    expect(p.scenarioState.player.northKnown).toBe(false);
    expect(view(p).sceneDescription).not.toContain('손잡이');
    expect(ids(p)).not.toContain('tell_door');
    p=walk(['watch'],p);
    expect(p.currentStageId).toBe('door_entry');
    expect(view(p).sceneDescription).toContain('카운터');
    expect(p.scenarioState.player.northKnown).toBe(true);
    expect(p.scenarioState.player.northSeen).toBe(false);
    expect(p.scenarioState.knowledge.knownFacts).toContain('북쪽 계단문이 열리지 않는다는 말을 들었다.');
    expect(ids(p)).toContain('tell_door');
    p=walk(['tell_door'],p);
    expect(p.scenarioState.player.doorReported).toBe(true);
  });
  it('allows a decision after completing the bathroom visit', () => {
    let p=walk(['stairs','watch','tell_door','yes','solo','both']);
    expect(view(p).sceneDescription).not.toContain('안내문');
    p=walk(['ignore'],p);
    expect(p.currentStageId).toBe('bath');
    expect(p.scenarioState.player.bathDone).toBe(true);
    expect(ids(p)).toEqual(expect.arrayContaining(['check','drink','skip']));
    expect(walk(['check'],p).currentStageId).toBe('post_bath_check');
  });
  it('allows a new disclosure at the alarm without another song-selection loop', () => {
    let p=walk([...base,'back','sing']);
    expect(p.currentStageId).toBe('alarm_room');
    expect(p.storyTimeMinutes).toBe(37);
    expect(ids(p)).toContain('tell');
    p=walk(['tell'],p);
    expect(p.currentStageId).toBe('alarm_hall');
    expect(p.scenarioState.player.friendKnows).toBe(true);
  });
  it('does not request a redundant disclosure after the player has already told Yura',()=>{
    const p=walk([...base,'back','tell','sing']);
    expect(p.currentStageId).toBe('alarm_room');
    expect(ids(p)).not.toContain('tell');
  });
  it('allows a direct north door attempt even when already known', () => {
    let p=walk([...base,'back','tell','explain','leave','north']);
    expect(ids(p)).toContain('try');
    expect(view(p).sceneArtVariant).toBe('north-door-notice');
    p=walk(['try'],p);
    expect(p.scenarioState.player.northRetried).toBe(true);
    expect(ids(p)).not.toContain('try');
    expect(view(p).sceneArtVariant).toBe('north-door-notice');
  });
  it('does not force another corridor check before continuing to sing',()=>{
    let p=walk(['stairs','enter','yes','solo','drink']);
    expect(p.currentStageId).toBe('sing_loop');
    expect(ids(p)).not.toContain('look');
    p=walk(['song'],p);
    expect(p.currentStageId).toBe('alarm_room');
    expect(p.storyTimeMinutes).toBe(37);
  });
  it('retreats along the stairs to the second-floor hall and preserves Yura through rescue',()=>{
    let p=walk(exposed);
    expect(p.currentStageId).toBe('exposure');
    expect(view(p).sceneArtVariant).toBe('smoky-stairs');
    expect(view(p).sceneDescription).toContain('유라가 곁에서 기침');
    expect(available(p).find(x=>x.id==='retreat')?.text).toBe('연기를 피해 왔던 길을 되돌아가 2층으로 올라간다.');
    expect(ids(p)).not.toContain('retreat_room');
    p=walk(['retreat'],p);
    expect(p.currentStageId).toBe('injury');
    expect(view(p).sceneArtVariant).toBe('smoky-hall');
    expect(p.scenarioState.player.location).toBe('2층 · 공용홀');
    expect(last(p)).toContain('유라와 왔던 길');
    expect(view(p).sceneDescription).toContain('유라가 옆에서');
    expect(ids(p)).toContain('room');
    expect(ids(p)).toContain('north');
    expect(p.scenarioState.player.southDoorClosed).toBe(true);
    p=walk(['call'],p);
    expect(p.endingId).toBe('E_INJURY');
    expect(last(p)).toContain('유라와 함께');
    expect(view(p).ending?.description).toContain('유라도 구급대원');
  });
  it('reports the actual number of people when Yura has separated',()=>{
    let p=walk(['stairs','enter','yes','solo','stay','leave','split','help','own']);
    expect(p.currentStageId).toBe('shelter9');
    expect(p.scenarioState.player.separated).toBe(true);
    expect(view(p).sceneDescription).not.toContain('유라가 내 옆');
    p=walk(['call'],p);
    expect(last(p)).toContain('현재 인원 1명');
    expect(last(p)).toContain('유라와 떨어졌다고');
    expect(view(p).sceneDescription).not.toContain('유라가 곁에서');
  });
  it('retreats to the actual room after exposure from a room instead of describing stairs',()=>{
    let p=walk(['stairs','enter','yes','solo','stay','wait','wait','wait','wait','shelter']);
    expect(p.currentStageId).toBe('shelter9');
    p=walk(['wait','risk'],p);
    expect(p.currentStageId).toBe('exposure');
    expect(ids(p)).not.toContain('retreat');
    expect(ids(p)).toContain('retreat_room');
    p=walk(['retreat_room'],p);
    expect(p.currentStageId).toBe('shelter9');
  });
  it('offers a location-unknown rumor at normal expiry rather than forcing alarm',()=>{
    const p=walk(['stairs','enter','no','solo','stay','ask']);
    expect(p.currentStageId).toBe('early_hall');
    expect(p.scenarioState.player.heard).toBe(true);
    expect(p.scenarioState.player.locationHeard).toBe(false);
    expect(last(p)).toContain('저도 잘 모르겠어요');
    expect(ids(p)).not.toContain('back');
  });
  it('closes the south door, crosses the hall, and asks staff before optionally joining room 7',()=>{
    let p=walk(['stairs','enter','yes','solo','stay','wait','wait','leave','south','back']);
    expect(p.currentStageId).toBe('escape_hall');
    expect(p.scenarioState.player.southDoorClosed).toBe(true);
    expect(ids(p)).toContain('north');
    p=walk(['north','try','retreat'],p);
    expect(p.currentStageId).toBe('late_hall');
    expect(p.scenarioState.world.hallSmoke).toBe(true);
    expect(ids(p)).toContain('ask_shelter');
    p=walk(['ask_shelter'],p);
    expect(last(p)).toContain('방에 들어가 있어도 될까요');
    expect(ids(p)).not.toContain('ask_shelter');
    p=walk(['near'],p);
    expect(p.currentStageId).toBe('shelter7');
    expect(last(p)).toContain('저희도 같이 들어가도 될까요');
    expect(p.scenarioState.player.jeongTogether).toBe(true);
    p=walk(['call'],p);
    expect(last(p)).toContain('현재 인원 3명');
  });
  it('does not offer staff permission after staff have evacuated',()=>{
    const p=walk(['stairs','enter','yes','solo','stay','wait','wait','wait','wait','wait','wait','leave','north','try','south','back','room']);
    expect(p.currentStageId).toBe('late_hall');
    expect(p.scenarioState.world.staffEvacuated).toBe(true);
    expect(ids(p)).not.toContain('ask_shelter');
    expect(ids(p)).toContain('own');
  });
  it('uses the user-proposed phone dialogue without the internal compass name',()=>{
    const p=walk(['stairs','watch']);
    expect(last(p)).toContain('문이 안 열린다고? 나 방금 계단으로 올라왔는데?');
    expect(last(p)).toContain('PC방 쪽 계단');
    expect(last(p)).not.toContain('북쪽');
  });
  it('accepts an explicitly empty resultText and keeps the full action history', () => {
    const p=walk(['lift','enter','yes','solo','both','door']);
    expect(p.currentStageId).toBe('door_mid');
    expect(p.scenarioState.player.northKnown).toBe(true);
    expect(p.actionHistory?.at(-1)?.resultText).toBe('');
    expect(p.actionHistory?.at(-1)?.actionText).toBe('무슨 일인지 잠시 지켜본다.');
    expect(p.actionHistory?.at(-1)?.endedAtMinute).toBe(p.storyTimeMinutes);
  });
  it('rejects missing, non-string and whitespace-only resultText', () => {
    const invalid=structuredClone(scenario);
    const outcome=invalid.scenes[0]!.actions[0]!.outcomes[0]!;
    for(const value of [undefined, null, 42, '   ']){
      Reflect.set(outcome,'resultText',value);
      expect(()=>validateScenarioV2(invalid)).toThrow(/resultText/);
    }
  });
  it('records the completed question and does not repeat the witness arrival', () => {
    let p=walk(['lift','enter','no','solo','bath','door','report','listen','bath_continue','check','ask','search']);
    expect(p.currentStageId).toBe('info_result');
    expect(p.scenarioState.player.askedPeople).toBe(true);
    expect(view(p).sceneDescription).toContain('남쪽 계단에서 올라온 사람이');
    p=walk(['more'],p);
    expect(p.scenarioState.player.witnessArrivalSeen).toBe(true);
    expect(view(p).sceneDescription).toContain('아까 아래층에 불이 났다고 말했던 사람');
    expect(view(p).sceneDescription).not.toContain('남쪽 계단에서 올라온 사람이');
  });
  it('does not offer a report to staff after evacuation in seen7', () => {
    const p=walk(['lift','enter','yes','solo','stay','counter','refund','wait','wait','look','wait','leave','observe7']);
    expect(p.currentStageId).toBe('seen7');
    expect(p.scenarioState.world.staffEvacuated).toBe(true);
    expect(ids(p)).not.toContain('staff');
  });
  it('does not count the room 7 patron after moving to room 9', () => {
    const p=walk(['lift','watch','leave','yes','sing','bath','ignore','back','song_until_1_28','counter','ask','record','stop','ask','south','back','room','near','wait','wait','answer','risk','hall','north','try','retreat','own','friend','call']);
    expect(p.currentStageId).toBe('rescue9');
    expect(p.scenarioState.player.jeongTogether).toBe(false);
    expect(last(p)).toContain('현재 인원 2명');
  });
  it('R1: hides redundant corridor observation after smoke is visible', () => {
    let p=walk(['stairs','enter','yes','solo','stay','wait','wait','look']);
    expect(p.scenarioState.world.hallSmoke).toBe(false);
    expect(last(p)).toContain('아직 연기가 보이지 않는다');
    p=walk(['lift','watch','leave','yes','sing','bath','ignore','back','song_until_1_28','wait','wait','wait','wait']);
    expect(p.storyTimeMinutes).toBe(40.75);
    expect(view(p).sceneDescription).toContain('복도에 연기가 보인다');
    expect(ids(p)).not.toContain('look');
  });
  it('R1: preserves a new observation when smoke arrives during look', () => {
    let p=walk(['stairs','watch','leave','yes','sing','stay_until_1_38','counter','refund','wait','wait']);
    expect(p.storyTimeMinutes).toBe(40);
    expect(ids(p)).toContain('look');
    expect(view(p).sceneDescription).not.toContain('복도에 연기가 보인다');
    p=walk(['look'],p);
    expect(p.storyTimeMinutes).toBe(40.5);
    expect(last(p)).toBe('');
    expect(view(p).sceneDescription).toContain('복도에 연기가 보인다');
  });
  it('R2: does not introduce the witness after learning the fire location from others', () => {
    const p=walk(['lift','watch','tell_door','yes','solo','both','listen','investigate','staff','bath_continue','skip','tell','solo_check','ask']);
    expect(p.storyTimeMinutes).toBe(31.75);
    expect(p.currentStageId).toBe('solo_hall');
    expect(last(p)).toContain('아래층 카페');
    expect(p.scenarioState.player.locationHeard).toBe(true);
    expect(p.scenarioState.player.witnessArrivalSeen).toBe(false);
    expect(view(p).sceneDescription).not.toMatch(/남쪽 계단에서 올라온 사람이|아까 아래층에 불이 났다고 말했던 사람/);
  });
  it('T0148: uses the same witness arrival threshold before 31.5 minutes', () => {
    const p=walk(['stairs','watch','tell_door','yes','solo','both','listen','investigate','staff','bath_continue','check','ask']);
    expect(p.storyTimeMinutes).toBeLessThan(31.5);
    expect(p.scenarioState.player.askedPeople).toBe(true);
    expect(p.scenarioState.player.locationHeard).toBe(false);
    expect(last(p)).toContain('어디인지는 잘 모르겠어요');
    expect(ids(p)).not.toContain('people');
  });
  it('T0148: receives cafe information between 31.5 and 34 minutes', () => {
    const p=walk(['lift','enter','yes','sing','bath','door','report','listen','investigate','staff','bath_continue','check','ask']);
    expect(p.storyTimeMinutes).toBe(31.75);
    expect(p.scenarioState.player.locationHeard).toBe(true);
    expect(p.scenarioState.player.askedPeople).toBe(true);
    expect(p.scenarioState.player.fireSource).toBe('hearsay');
    expect(last(p)).toContain('아래층 카페');
  });
  it('T0310: does not presume the object held by Yura', () => {
    const p=walk(['stairs','enter','yes','solo','stay','leave']);
    expect(last(p)).toBe('유라가 따라 일어난다.');
  });
  it('restores solo_alarm at minute 37 and both reunion paths', () => {
    let p=walk(['lift','watch','tell_door','yes','solo','both','listen','investigate','staff','bath_continue','skip','tell','solo_check']);
    expect(p.currentStageId).toBe('solo_hall');
    for (const time of [31.5,32,34,37]) {
      p=walk(['wait'],p);
      expect(p.storyTimeMinutes).toBe(time);
      if(time<37){
        expect(p.currentStageId).toBe('solo_hall');
        expect(view(p).sceneDescription).toMatch(/^공용홀에 서 있다/);
      }
    }
    expect(p.currentStageId).toBe('solo_alarm');
    expect(p.scenarioState.world.alarm).toBe(true);
    expect(p.scenarioState.player.knowsAlarm).toBe(true);
    expect(last(p)).toBe('경보음이 들리기 시작한다.');
    for (const id of ['back','call']) {
      const q=walk([id],p);
      expect(q.currentStageId).toBe('alarm_hall');
      expect(q.scenarioState.player.separated).toBe(false);
      expect(view(q).sceneDescription).toContain('유라가 내 옆');
    }
  });
  it('checks reachable views, available actions and endings on seeded plays', () => {
    let rng=93233;
    const next=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;};
    for(let i=0;i<300;i++){
      let p=start();
      for(let j=0;j<150&&p.state==='PLAYING';j++){
        const a=available(p);
        expect(a.length,`${p.currentStageId} ${p.storyTimeMinutes}`).toBeGreaterThan(0);
        expect(new Set(a.map(x=>x.text)).size).toBe(a.length);
        p=executeActionV2(p,scenario,a[Math.floor(next()*a.length)]!.id).playData;
        view(p);
      }
      expect(['CLEARED','FAILED']).toContain(p.state);
    }
  },120000);

  it('c7: suppresses duplicate text and uses state-specific lift question after stair retreat', () => {
    let p=walk(["stairs", "enter", "yes", "sing", "both", "door", "report", "listen", "bath_continue", "skip", "sing_until_1_24", "counter", "refund", "record", "south", "exit", "lift"]);
    expect(p.currentStageId).toBe('lift_lobby');
    expect(ids(p)).not.toContain('stairs');
    expect(ids(p)).toContain('retreat');
    expect(ids(p)).toContain('ask_known');
    p=walk(['ask_known','retreat','ask_shelter','own','friend','call','respond'],p);
    expect(p.endingId).toBe('E_RESCUED');
    expect(view(p).ending?.description).toContain('유라도 곁에서 숨을 고른다.');
    const history=p.actionHistory??[];
    expect(history.find(x=>x.actionId==='refund')?.resultText).toBe('');
    expect(history.find(x=>x.actionId==='call')?.resultText).toContain('유라가 목이 따갑다고');
  });
  it('c7: preserves an unknown-fire question, answers room inspection without inventing symptoms', () => {
    const p=walk(["stairs", "watch", "tell_door", "yes", "solo", "stay_until_1_38", "counter", "refund", "record", "lift", "ask", "stairs", "back", "ask_known", "room", "ask_shelter", "own", "door", "call", "respond"]);
    expect(p.endingId).toBe('E_RESCUED');
    const history=p.actionHistory??[];
    expect(history.find(x=>x.actionId==='ask')?.resultText).toContain('불이 났다는');
    expect(history.find(x=>x.actionId==='door')?.resultText).toContain('문틈으로 연기가 새어 들어오는 모습은 보이지 않는다');
    expect(history.find(x=>x.actionId==='call')?.resultText).not.toContain('유라가 목이 따갑다고');
  });
  it('c7: ordinary 30-minute departure has a neutral ending title and context-aware dialogue', () => {
    const p=walk(["stairs", "enter", "no", "solo", "stay_until_0_10", "ask", "leave", "south", "exit", "report_fire", "go"]);
    expect(p.endingId).toBe('E_EARLY');
    expect(view(p).ending?.title).toBe('새벽의 귀갓길');
    expect(view(p).ending?.description).toContain('서비스 받았으면');
    expect(p.scenarioState.player.finishedRegularSession).toBe(true);
  });
  it('c7: departure from the common hall does not promise an outdoor arrival', () => {
    let p=walk(['stairs','enter','no','solo','stay','ask']);
    expect(available(p).find(x=>x.id==='leave')?.text).toBe('유라와 함께 나갈 길을 정한다.');
    p=walk(['leave'],p);
    expect(p.currentStageId).toBe('escape_hall');
    expect(view(p).sceneDescription).not.toMatch(/^2층 공용홀에 선다/);
    p=walk(['south'],p);expect(last(p)).toBe('');
  });
  it('c7: checking a failed north door gives its result in the scene without duplicate result text', () => {
    const p=walk(['stairs','enter','yes','solo','stay','leave','north','try']);
    expect(p.currentStageId).toBe('north');expect(last(p)).toBe('');
    expect(view(p).sceneArtVariant).toBe('north-door-plain');
    expect(view(p).sceneDescription).toContain('열리지 않는다');
    expect(ids(p)).not.toContain('try');
  });
  it('c7: movement back to hall does not invent knowledge of unseen exit conditions', () => {
    let p=walk(['stairs','enter','yes','solo','stay','leave','split','help']);
    expect(available(p).find(x=>x.id==='return')?.text).toBe('공용홀로 다시 나간다.');
    const before=p.scenarioState.player;
    p=walk(['return'],p);
    expect(p.currentStageId).toBe('escape_hall');
    expect(p.scenarioState.player.northKnown).toBe(before.northKnown);
    expect(p.scenarioState.player.southObserved).toBe(before.southObserved);
  });

  it('c8: already received Yura contact is reflected in rescued ending', () => {
    const p=walk(["stairs", "watch", "tell_door", "yes", "sing", "drink", "song_until_1_31", "leave", "split", "help", "return", "lift", "stairs", "back", "north", "retreat", "ask_shelter", "near", "phone", "relay", "wait", "wait", "respond"]);
    expect(p.endingId).toBe('E_RESCUED');
    expect(p.scenarioState.player.yuraOutside).toBe(true);
    expect(p.scenarioState.player.yuraContact).toBe(true);
    expect(view(p).ending?.description).toContain('빌린 전화');
    expect(view(p).ending?.description).not.toContain('연락을 시도한다');
  });
  it('c8: explicit room-7 handoff and subsequent reunion', () => {
    let p=walk(['stairs','enter','yes','solo','stay','leave','split','help']);
    expect(last(p)).toContain('7번 방 앞에서 멈춘다');
    p=walk(['near'],p);
    expect(p.scenarioState.player.jeongTogether).toBe(true);
    expect(last(p)).toContain('아까 본 손님을 다시');
  });
  it('c8: preserves overheard but unconfirmed exit rumor', () => {
    const p=walk(['stairs','enter','no','solo','stay','follow','south','exit','go']);
    expect(p.scenarioState.player.exitRumorOverheard).toBe(true);
    expect(view(p).ending?.description).not.toContain('평소처럼');
  });
  it('c8: reports another guest in escape ending', () => {
    const p=walk(["stairs", "enter", "yes", "sing", "stay_until_1_38", "leave", "split", "follow", "exit", "report_person", "go"]);
    expect(p.endingId).toBe('E_EXIT');
    expect(view(p).ending?.description).toContain('현장 대원에게 전달');
  });
  it('c8: exposure is reflected even when rescued in room', () => {
    const p=walk(["lift", "enter", "yes", "solo", "both", "door", "bath", "listen", "bath_continue", "skip", "tell", "out", "explain", "back", "song_until_1_21", "leave", "split", "help", "near", "wait", "wait", "answer", "wait", "wait", "risk", "hall", "room", "own", "phone", "relay", "other"]);
    expect(p.endingId).toBe('E_RESCUED');
    expect(view(p).ending?.description).toContain('연기를 마셨다고');
  });
  it('c8: failure title and body do not require a phone event or expose a production note', () => {
    const p=walk(["lift", "watch", "leave", "yes", "sing", "stay_until_1_38", "wait", "check", "refund", "record", "north", "try", "south", "risk", "continue"]);
    expect(p.endingId).toBe('E_COLLAPSE');
    expect(view(p).ending?.title).toBe('희미해지는 경보음');
    expect(view(p).ending?.description).not.toContain('[대피 실패');
  });
  it('c8.1: every conditional narrative has nonblank text, including unreachable ones', () => {
    for (const node of [...scenario.scenes, ...scenario.endings]) {
      for (const n of node.narratives ?? []) expect(n.text.trim().length, node.id).toBeGreaterThan(0);
    }
  });
  it('c8.1: investigation-driven departure does not imply time expiry was the reason', () => {
    const p=walk(['lift','enter','no','solo','both','door','bath','listen','back','tell','solo_check','ask','back','leave']);
    expect(p.currentStageId).toBe('normal_exit');
    expect(p.storyTimeMinutes).toBe(31.75);
    expect(view(p).sceneDescription).toContain('유라가 고개를 끄덕인다. 이용시간은 이미 끝나 있다.');
    expect(view(p).sceneDescription).not.toContain('이용시간이 끝나 유라와 함께 방을 나선다.');
  });

  it('c8.1: do not lament forfeited karaoke time after witnessing the fire', () => {
    const p=walk(['stairs','watch','tell_door','yes','solo','both','ignore','check','back','end','counter','ask','leave','lift','north','south','north','south','exit','go']);
    expect(p.endingId).toBe('E_EARLY');
    expect(p.scenarioState.player.seenFire).toBe(true);
    expect(view(p).ending?.description).toContain('진짜 불이 났네');
    expect(view(p).ending?.description).not.toContain('다음에 또 오면 되지');
  });

});
