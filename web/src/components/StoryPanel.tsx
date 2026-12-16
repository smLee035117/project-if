import { useLayoutEffect, useRef, useState } from 'react'
import type { PlayAction } from '../types/play'

interface StoryPanelProps {
  description: string
  result: string | null
  actions: PlayAction[]
  disabled: boolean
  onAction: (id: string) => void
}

interface Page {
  result?: string
  description?: string
  actions?: PlayAction[]
  moreActions?: boolean
}

function words(text: string): string[] {
  return text.match(/\S+\s*|\s+/gu) ?? []
}

function paginate(measure: HTMLElement, full: Page, height: number): Page[] {
  if (height <= 0) return [full]

  function fits(page: Page) {
    const children: HTMLElement[] = []
    for (const [value, className] of [[page.result, 'story-result'], [page.description, 'story-description']]) {
      if (!value) continue
      const paragraph = document.createElement('p')
      paragraph.className = 'story-text ' + className
      paragraph.textContent = value
      children.push(paragraph)
    }
    const controls = document.createElement('div')
    const labels = page.actions?.map((action) => action.text) ?? ['계속']
    if (page.moreActions) labels.push('계속')
    controls.className = 'story-choices'
    controls.dataset.count = String(labels.length)
    for (const label of labels) {
      const button = document.createElement('button')
      button.className = 'story-choice'
      button.textContent = label
      controls.append(button)
    }
    children.push(controls)
    measure.replaceChildren(...children)
    return measure.offsetHeight <= height
  }

  if (fits(full)) return [full]

  const actions = [...(full.actions ?? [])]
  const actionPages: Page[] = []
  // Extremely short windows can need multiple pages even for the choices alone.
  if (!fits({ actions })) {
    const pending = actions.splice(0)
    while (pending.length) {
      const portion = [pending.shift()!]
      while (pending.length && fits({
        actions: [...portion, pending[0]],
        moreActions: pending.length > 1,
      })) portion.push(pending.shift()!)
      actionPages.push({ actions: portion, moreActions: pending.length > 0 })
    }
  }
  const pages: Page[] = []
  function paginateText(tokens: string[], field: 'result' | 'description') {
    let start = 0
    while (start < tokens.length) {
      let end = start + 1
      while (end < tokens.length && fits({ [field]: tokens.slice(start, end + 1).join('') })) end++
      pages.push({ [field]: tokens.slice(start, end).join('') })
      start = end
    }
  }

  const suffix = words(full.description ?? '')
  const firstActions = actionPages.shift() ?? { actions }
  let start = 0
  while (start < suffix.length && !fits({ description: suffix.slice(start).join(''), ...firstActions })) start++
  paginateText(words(full.result ?? ''), 'result')
  paginateText(suffix.slice(0, start), 'description')
  return [...pages, { description: suffix.slice(start).join(''), ...firstActions }, ...actionPages]
}

export default function StoryPanel({ description, result, actions, disabled, onAction }: StoryPanelProps) {
  const panel = useRef<HTMLElement>(null)
  const measure = useRef<HTMLDivElement>(null)
  const [pages, setPages] = useState<Page[]>([])
  const [index, setIndex] = useState(0)
  const current = pages[index] ?? { description, result: result ?? undefined, actions }

  useLayoutEffect(() => {
    const element = panel.current
    const ruler = measure.current
    if (!element || !ruler) return
    let active = true
    const layout = () => {
      if (!active) return
      const top = element.parentElement?.getBoundingClientRect().top ?? 0
      const available = Math.floor(window.innerHeight - top - 12)
      const resultPages = paginate(ruler, { description, result: result ?? undefined, actions }, available)
      ruler.replaceChildren()
      setPages(resultPages)
      setIndex((page) => Math.min(page, resultPages.length - 1))
    }
    layout()
    window.addEventListener('resize', layout)
    void document.fonts?.ready.then(layout)
    return () => {
      active = false
      window.removeEventListener('resize', layout)
    }
  }, [description, result, actions])

  useLayoutEffect(() => {
    const element = panel.current
    if (!element) return
    const fit = () => {
      const top = element.parentElement?.getBoundingClientRect().top ?? 0
      const inset = Math.max(0, window.innerHeight - top - 12 - element.offsetHeight)
      element.style.marginTop = `min(${inset}px, var(--photo-open))`
    }
    fit()
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(fit)
    observer?.observe(element)
    window.addEventListener('resize', fit)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', fit)
    }
  }, [index, pages])

  return (
    <>
      <section
        className="story-panel"
        aria-label="지문과 선택지"
        aria-live="polite"
        ref={panel}
      >
        {current.result && <p className="story-text story-result">{current.result}</p>}
        {current.description && <p className="story-text story-description">{current.description}</p>}
        <div className="story-choices" data-count={current.actions ? current.actions.length + Number(Boolean(current.moreActions)) : 1}>
          {current.actions?.map((action) => (
            <button className="story-choice" type="button" disabled={disabled} key={action.id} onClick={() => onAction(action.id)}>
              {action.text}
            </button>
          ))}
          {(!current.actions || current.moreActions) && (
            <button className="story-choice" type="button" onClick={() => setIndex(index + 1)}>계속</button>
          )}
        </div>
      </section>
      <div className="story-panel story-measure" ref={measure} aria-hidden="true" />
    </>
  )
}
