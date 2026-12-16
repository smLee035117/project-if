import { useState } from 'react'

const storageKey = 'project-if:scene-photos'

function readPhotosEnabled() {
  try {
    return window.localStorage.getItem(storageKey) !== 'off'
  } catch {
    return true
  }
}

/** Whether scene photos are shown. Kept in this browser only; the server never sees it. */
export function usePhotosEnabled() {
  const [enabled, setEnabled] = useState(readPhotosEnabled)

  function toggle() {
    const next = !enabled
    setEnabled(next)
    try {
      if (next) window.localStorage.removeItem(storageKey)
      else window.localStorage.setItem(storageKey, 'off')
    } catch {
      // Storage may be blocked; the choice still holds for this page.
    }
  }

  return [enabled, toggle] as const
}
