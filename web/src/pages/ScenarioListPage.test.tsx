/* @vitest-environment jsdom */

import '@testing-library/jest-dom/vitest'

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'

import ScenarioListPage from './ScenarioListPage'
import { getScenarios } from '../api/plays'
import { ApiError } from '../api/http'
import { createPlay, findActivePlay } from '../features/scenario-entry'

vi.mock('../api/plays', () => ({
  getScenarios: vi.fn(),
}))

vi.mock('../features/scenario-entry', () => ({
  findActivePlay: vi.fn(),
  createPlay: vi.fn(),
  restartPlay: vi.fn(),
}))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(getScenarios).mockResolvedValue([
    { scenarioId: 'office_fire_01', title: '퇴근하겠습니다', version: '1' },
    { scenarioId: 'absence_01', title: '부재중', version: '1' },
  ])
  vi.mocked(findActivePlay).mockResolvedValue(null)
})

afterEach(() => {
  cleanup()
})

it.each([
  [429, /새로 시작한 요청이 너무 많습니다/],
  [500, /요청을 완료하지 못했습니다/],
])('시작 요청이 %i로 실패하면 원인에 맞게 안내한다', async (status, message) => {
  const user = userEvent.setup()
  vi.mocked(createPlay).mockRejectedValue(new ApiError(status, null))

  render(
    <MemoryRouter>
      <ScenarioListPage />
    </MemoryRouter>,
  )

  await user.click(await screen.findByRole('button', { name: '게임 시작' }))
  expect(screen.queryByText('퇴근하겠습니다')).not.toBeInTheDocument()
  expect(createPlay).toHaveBeenCalledWith('absence_01')
  expect(await screen.findByRole('alert')).toHaveTextContent(message)
})
