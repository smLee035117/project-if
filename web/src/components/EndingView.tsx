import { Link } from 'react-router-dom'
import type { PlayViewV2 } from '../types/play'

interface EndingViewProps {
  view: PlayViewV2
}

// Navigation stays a link (new tab, screen readers); it only looks like a button.
function BackToList() {
  return <Link className="ending-back" to="/">시나리오 목록으로 돌아가기</Link>
}

export default function EndingView({
  view,
}: EndingViewProps) {
  if (view.state === 'PLAYING') {
    return null
  }

  if (view.state === 'GIVEN_UP') {
    return (
      <section>
        <h2>플레이를 포기했습니다.</h2>
        <BackToList />
      </section>
    )
  }

  const history = view.actionHistory ?? []

  return (
    <section>
      <h2>
        {view.ending?.title ?? '플레이 종료'}
      </h2>

      <p>
        {view.state === 'CLEARED'
          ? '생존'
          : '실패'}
      </p>

      <p className="story-text">{view.ending?.description}</p>

      <details className="ending-history">
        <summary>
          <span>플레이 기록</span>
          <span className="ending-history-meta">
            행동 {history.length}개 · 총 {view.storyTimeMinutes}분
          </span>
        </summary>

        <ol>
          {history.map((entry) => (
            <li key={entry.sequence}>
              <p>
                <strong>{entry.actionText}</strong>
              </p>

              <p>
                {entry.startedAtMinute}분
                {' → '}
                {entry.endedAtMinute}분
              </p>

              {entry.resultText && (
                <p className="story-text">{entry.resultText}</p>
              )}
            </li>
          ))}
        </ol>
      </details>

      <BackToList />
    </section>
  )
}
