import { useState } from 'react'

const storageKey = 'project-if:scene-photos'

/** The browser asked to save data (Chromium's Save-Data / data saver). Not reported by Safari. */
function prefersSavingData() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  return connection?.saveData === true
}

function readPhotosEnabled() {
  try {
    const stored = window.localStorage.getItem(storageKey)
    if (stored === 'on') return true
    if (stored === 'off') return false
  } catch {
    // Storage may be blocked; fall back to the browser's hint.
  }
  return !prefersSavingData()
}

/**
 * Whether scene photos and the paper texture are loaded. Off means text only.
 * A choice the player makes wins over the data saver default; it stays in this browser only.
 */
export function usePhotosEnabled() {
  const [enabled, setEnabled] = useState(readPhotosEnabled)

  function toggle() {
    const next = !enabled
    setEnabled(next)
    try {
      window.localStorage.setItem(storageKey, next ? 'on' : 'off')
    } catch {
      // Storage may be blocked; the choice still holds for this page.
    }
  }

  return [enabled, toggle] as const
}
