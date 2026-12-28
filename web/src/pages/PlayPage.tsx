
import { useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { getPlay } from '../api/plays'
import { ApiError } from '../api/http'
import {
  executeAction,
  abandonPlay,
} from '../features/play-session'
import type { PlayUpdate } from '../features/play-session'
import type { PlayViewV2 } from '../types/play'
import EndingView from '../components/EndingView'
import PlayStage from '../components/PlayStage'
import { getSceneArt, getSceneTransition, showsNorthDoorNotice } from '../features/scene-art'
import { usePhotosEnabled } from '../features/photo-preference'

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    switch (error.status) {
      case 400:
        return '유효하지 않은 요청입니다.'
      case 401:
        return '게스트 세션이 없거나 만료되었습니다.'
      case 404:
        return '플레이가 만료되었거나 이야기가 업데이트되어 이어할 수 없습니다. 목록에서 새로 시작해 주세요.'
    }
  }

  return '서버와 통신하지 못했습니다. 현재 상태를 다시 확인해 주세요.'
}

export default function PlayPage() {
  const { playId } = useParams<{ playId: string }>()

  if (!playId) {
    return <p>잘못된 플레이 주소입니다.</p>
  }

  return (
    <PlaySession
      key={playId}
      playId={playId}
    />
  )
}

function PlaySession({ playId }: { playId: string }) {
  const [view, setView] = useState<PlayViewV2 | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [resultText, setResultText] = useState<string | null>(null)
  const [lastActionId, setLastActionId] = useState<string>()
  const [lastFromSceneId, setLastFromSceneId] = useState<string>()
  const [readTransition, setReadTransition] = useState({ version: -1, steps: 0 })
  const [northDoorNoticeSeen, setNorthDoorNoticeSeen] = useState(false)
  const [photosEnabled, togglePhotos] = usePhotosEnabled()

  const requestLock = useRef(false)

  useEffect(() => {
    let cancelled = false

    getPlay(playId)
      .then((data) => {
        if (!cancelled) {
          setView(data)
          if (showsNorthDoorNotice(data)) setNorthDoorNoticeSeen(true)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setError(getErrorMessage(error))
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
  }, [playId])

  async function runUpdate(
    task: () => Promise<PlayUpdate>,
    actionId?: string,
    fromSceneId?: string,
  ) {
    if (requestLock.current) return

    requestLock.current = true
    setBusy(true)
    setError(null)
    setNotice(null)

    try {
      const update = await task()

      setView(update.view)
      if (showsNorthDoorNotice(update.view, update.resultText)) setNorthDoorNoticeSeen(true)
      setResultText(update.resultText)
      setLastActionId(actionId)
      setLastFromSceneId(fromSceneId)
      setNotice(update.notice)
    } catch (error) {
      setError(getErrorMessage(error))
      setResultText(null)
    } finally {
      requestLock.current = false
      setBusy(false)
    }
  }

  function handleAction(actionId: string) {
    if (
      !view ||
      view.state !== 'PLAYING' ||
      requestLock.current ||
      error
    ) {
      return
    }

    void runUpdate(
      () => executeAction(playId, actionId, view.version),
      actionId,
      view.currentSceneId,
    )
  }

  function handleGiveUp() {
    if (
      !view ||
      view.state !== 'PLAYING' ||
      requestLock.current ||
      error
    ) {
      return
    }

    const confirmed = window.confirm(
      '현재 플레이를 포기하시겠습니까?',
    )

    if (!confirmed) return

    void runUpdate(() =>
      abandonPlay(playId, view.version),
    )
  }

  async function refreshPlay() {
    if (requestLock.current) return

    requestLock.current = true
    setBusy(true)
    setError(null)
    setNotice(null)
    setResultText(null)
    setLastActionId(undefined)
    setLastFromSceneId(undefined)

    try {
      const latest = await getPlay(playId)
      setView(latest)
      if (showsNorthDoorNotice(latest)) setNorthDoorNoticeSeen(true)
      setNotice('현재 진행 상태를 확인했습니다.')
    } catch (error) {
      setError(getErrorMessage(error))
    } finally {
      requestLock.current = false
      setBusy(false)
    }
  }

  if (loading) {
    return <p>플레이를 불러오는 중입니다.</p>
  }

  if (!view) {
    return (
      <main>
        <p role="alert">
          {error ?? '플레이 정보가 없습니다.'}
        </p>

        <button
          disabled={busy}
          onClick={() => void refreshPlay()}
        >
          다시 조회
        </button>

        <p>
          <Link to="/">시나리오 목록으로 돌아가기</Link>
        </p>
      </main>
    )
  }

  if (view.state !== 'PLAYING') {
    return (
      <main className="ending-screen" onDragStart={(event) => event.preventDefault()}>
        <h1>{view.scenarioTitle}</h1>
        {resultText && <p className="story-text story-result">{resultText}</p>}
        <EndingView view={view} />
      </main>
    )
  }

  // Transitions only keep a result on the photo of the place it happened; without photos, read straight through.
  const transition = photosEnabled ? getSceneTransition(view, resultText, lastActionId, lastFromSceneId) : undefined
  const stepsRead = readTransition.version === view.version ? readTransition.steps : 0
  // The place left behind, then any place walked through, before arriving.
  const step = transition && [
    { art: transition.art, description: transition.description, result: transition.result },
    ...(transition.passage ? [{ ...transition.passage, description: '' }] : []),
  ][stepsRead]
  const art = step ? step.art : getSceneArt(view, northDoorNoticeSeen)
  return (
    <PlayStage
      key={photosEnabled ? art?.file ?? 'no-art' : 'photos-off'}
      view={view}
      art={photosEnabled ? art : undefined}
      location={art?.location}
      photosEnabled={photosEnabled}
      onTogglePhotos={togglePhotos}
      description={step ? step.description : transition?.arrivalDescription ?? view.sceneDescription}
      result={step ? step.result : transition ? transition.arrivalResult ?? null : resultText}
      busy={busy}
      error={error}
      notice={notice}
      onAction={handleAction}
      onContinue={step ? () => setReadTransition({ version: view.version, steps: stepsRead + 1 }) : undefined}
      onGiveUp={handleGiveUp}
      onRefresh={() => void refreshPlay()}
    />
  )
}
