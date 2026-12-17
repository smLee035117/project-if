
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { getScenarios } from '../api/plays'
import { ApiError } from '../api/http'
import {
  findActivePlay,
  createPlay,
  restartPlay,
} from '../features/scenario-entry'
import type {
  ScenarioSummary,
  PlayResponse,
} from '../types/play'

export default function ScenarioListPage() {
  const navigate = useNavigate()

  const [scenarios, setScenarios] = useState<ScenarioSummary[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [entryError, setEntryError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [activePlay, setActivePlay] = useState<PlayResponse | null>(null)

  const requestLock = useRef(false)

  useEffect(() => {
    let cancelled = false

    getScenarios()
      .then((data) => {
        if (!cancelled) {
          setScenarios(data.filter((scenario) => scenario.scenarioId === "absence_01"))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setError('시나리오 목록을 불러오지 못했습니다.')
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
    }
  }, [])

  async function runRequest(task: () => Promise<void>) {
    if (requestLock.current) return

    requestLock.current = true
    setBusy(true)
    setEntryError(null)

    try {
      await task()
    } catch (error) {
      setActivePlay(null)
      setEntryError(
        error instanceof ApiError && error.status === 429
          ? '새로 시작한 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
          : '요청을 완료하지 못했습니다. 시나리오를 다시 선택해 현재 상태를 확인해 주세요.',
      )
    } finally {
      requestLock.current = false
      setBusy(false)
    }
  }

  function enterPlay(play: PlayResponse) {
    navigate(`/plays/${encodeURIComponent(play.playId)}`)
  }

  function startScenario(scenario: ScenarioSummary) {
    void runRequest(async () => {
      const active = await findActivePlay(scenario.scenarioId)
      if (active) {
        setActivePlay(active)
        return
      }

      const result = await createPlay(scenario.scenarioId)
      if (result.kind === 'existing') {
        setActivePlay(result.play)
        return
      }

      enterPlay(result.play)
    })
  }

  function handleRestart() {
    if (!activePlay || requestLock.current) return

    const confirmed = window.confirm(
      '기존 진행 기록을 포기하고 새로 시작하시겠습니까?',
    )

    if (!confirmed) return

    const previousPlay = activePlay

    void runRequest(async () => {
      const result = await restartPlay(previousPlay)

      if (result.kind === 'existing') {
        setActivePlay(result.play)
        return
      }

      enterPlay(result.play)
    })
  }

  if (loading) {
    return <p>시나리오를 불러오는 중입니다.</p>
  }

  if (error) {
    return <p role="alert">{error}</p>
  }

  return (
    <main className="start-screen">
      <h1>Project IF</h1>
      {scenarios.length === 0 && <p>공개된 시나리오가 없습니다.</p>}
      {scenarios.map((scenario) => (
        <article className="start-scenario" key={scenario.scenarioId}>
          <h2>{scenario.title}</h2>
          <p className="story-text">금요일 새벽. 친구와 상가 건물 앞에서 만난다. 코인노래방은 2층이다.</p>
          {activePlay ? (
            <div className="start-actions">
              <button disabled={busy} onClick={() => enterPlay(activePlay)}>이어하기</button>
              <button disabled={busy} onClick={handleRestart}>새로 시작</button>
            </div>
          ) : (
            <button disabled={busy} onClick={() => startScenario(scenario)}>게임 시작</button>
          )}
        </article>
      ))}
      {busy && <p role="status">요청을 처리하는 중입니다.</p>}
      {entryError && <p role="alert">{entryError}</p>}
    </main>
  )
}
