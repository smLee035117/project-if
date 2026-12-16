import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { getSceneArt } from '../features/scene-art'
import type { PlayViewV2 } from '../types/play'
import StoryPanel from './StoryPanel'

interface PlayStageProps {
  view: PlayViewV2
  art: ReturnType<typeof getSceneArt>
  location?: string
  photosEnabled: boolean
  onTogglePhotos: () => void
  description: string
  result: string | null
  busy: boolean
  error: string | null
  notice: string | null
  onAction: (id: string) => void
  onContinue?: () => void
  onGiveUp: () => void
  onRefresh: () => void
}

let paperArtReady: Promise<boolean> | undefined

function loadPaperArt() {
  return paperArtReady ??= Promise.all([0, 1, 2, 3].map((index) =>
    new Promise<boolean>((resolve) => {
      const image = new Image()
      image.onload = () => resolve(image.naturalWidth > 0)
      image.onerror = () => resolve(false)
      image.src = `${import.meta.env.BASE_URL}ui/paper/${index}.png`
    }),
  )).then((parts) => parts.every(Boolean))
}

export default function PlayStage({ view, art, location, photosEnabled, onTogglePhotos, description, result, busy, error, notice, onAction, onContinue, onGiveUp, onRefresh }: PlayStageProps) {
  const [photo, setPhoto] = useState<'loading' | 'holding' | 'ready' | 'unavailable'>(art ? 'loading' : 'unavailable')
  const [paperReady, setPaperReady] = useState(false)
  const [backgroundOnly, setBackgroundOnly] = useState(false)
  const actions = useMemo(() => onContinue
    ? [{ id: 'continue', text: '계속', available: true }]
    : view.actions.filter((action) => action.available), [onContinue, view.actions])
  const hasPhoto = Boolean(art) && photo !== 'unavailable'
  const revealed = photo === 'ready' || photo === 'unavailable'

  useEffect(() => {
    // Text-only reading downloads no paper texture at all.
    if (!photosEnabled) return
    let mounted = true
    void loadPaperArt().then((ready) => {
      if (mounted) setPaperReady(ready)
    })
    return () => { mounted = false }
  }, [photosEnabled])

  useEffect(() => {
    if (photo !== 'loading' && photo !== 'holding') return
    const next = photo === 'loading' ? 'unavailable' : 'ready'
    const timeout = window.setTimeout(() => {
      setPhoto((current) => current === photo ? next : current)
    }, photo === 'loading' ? 3000 : 1100)
    return () => window.clearTimeout(timeout)
  }, [photo])

  useEffect(() => {
    if (!backgroundOnly) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setBackgroundOnly(false)
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [backgroundOnly])

  const eyeLabel = backgroundOnly ? '지문과 선택지 표시' : '배경만 보기'

  return (
    <main className={`play-screen${photosEnabled && paperReady ? ' play-paper-ready' : ''}`} onDragStart={(event) => event.preventDefault()}>
      <header className="play-header">
        <span>{location ?? view.scenarioTitle}</span>
        <div className="play-tools">
          {hasPhoto && (
            <button className="play-eye" type="button" aria-label={eyeLabel} title={eyeLabel}
              aria-controls="play-reading" aria-pressed={backgroundOnly} disabled={!revealed}
              onClick={() => setBackgroundOnly(!backgroundOnly)}>
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.55"
                strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {backgroundOnly ? (
                  <path d="M10 6.2a10 10 0 0 1 2-.2c6.3 0 10 6 10 6a16 16 0 0 1-3.1 3.4M6.1 7.8A17 17 0 0 0 2 12s3.7 6 10 6c1.4 0 2.7-.3 3.9-.8M10.1 10.1a2.7 2.7 0 0 0 3.8 3.8M3 3l18 18" />
                ) : (
                  <>
                    <path d="M2 12s3.7-6 10-6 10 6 10 6-3.7 6-10 6-10-6-10-6Z" />
                    <circle cx="12" cy="12" r="2.7" />
                  </>
                )}
              </svg>
            </button>
          )}
          <details className="play-menu">
            <summary>메뉴</summary>
            <div>
              <Link to="/">시작 화면</Link>
              <button type="button" onClick={onTogglePhotos}>
                {photosEnabled ? '글로만 읽기' : '사진과 함께 읽기'}
              </button>
              <button type="button" disabled={busy || Boolean(error)} onClick={onGiveUp}>플레이 포기</button>
            </div>
          </details>
        </div>
      </header>
      {(notice || busy || error) && (
        <div className="play-status">
          {notice && <p role="status">{notice}</p>}
          {busy && <p role="status">요청을 처리하는 중입니다.</p>}
          {error && (
            <>
              <p role="alert">{error}</p>
              <button type="button" disabled={busy} onClick={onRefresh}>현재 상태 다시 조회</button>
            </>
          )}
        </div>
      )}
      <div className={hasPhoto ? 'play-stage' : 'play-stage play-stage-plain'}>
        {art && hasPhoto && (
          <img className={`play-photo${photo === 'loading' ? ' play-photo-loading' : ''}`}
            src={`${import.meta.env.BASE_URL}scenarios/${encodeURIComponent(view.scenarioId)}/${art.file}.jpg`}
            alt={art.alt} width="1536" height="1024" draggable={false}
            onLoad={() => setPhoto((current) => current === 'loading' ? 'holding' : current)}
            onError={() => setPhoto('unavailable')} />
        )}
        <div id="play-reading" className={`play-reading${!revealed || backgroundOnly ? ' play-reading-hidden' : ''}${photo === 'ready' ? ' play-reading-revealed' : ''}`}
          inert={!revealed || backgroundOnly}>
          <StoryPanel key={view.version} description={description} result={result}
            actions={actions} disabled={busy || Boolean(error)} onAction={onContinue ?? onAction} />
        </div>
      </div>
    </main>
  )
}
