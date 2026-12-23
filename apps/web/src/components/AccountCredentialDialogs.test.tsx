import { act, fireEvent, render, screen } from '@testing-library/react'
import { useState, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as api from '../api'
import AccountCredentialDialogs from './AccountCredentialDialogs'

const user = { id: 'u1', username: 'ada', email: 'ada@example.test', email_verified: true, status: 'online' as const, google_connected: true }

/** Holds the state the user bar normally keeps, with an account that only signs in with Google. */
function GoogleAccount() {
  const [hasPassword, setHasPassword] = useState(false)
  const [open, setOpen] = useState(true)
  const [pwNew, setPwNew] = useState('')
  const [pwConfirm, setPwConfirm] = useState('')
  const [pwError, setPwError] = useState<string | null>(null)
  const [pwSuccess, setPwSuccess] = useState(false)
  const [pwSaving, setPwSaving] = useState(false)
  const props = {
    user, token: null, isGoogleOnlyAccount: !hasPassword,
    setUser: () => setHasPassword(true),
    showPwModal: open, closePasswordModal: () => setOpen(false), passwordModalRef: { current: null },
    pwOld: '', setPwOld: () => {}, pwNew, setPwNew, pwConfirm, setPwConfirm,
    pwError, setPwError, pwSuccess, setPwSuccess, pwSaving, setPwSaving,
    pwShowOld: false, setPwShowOld: () => {}, pwShowNew: false, setPwShowNew: () => {},
  } as unknown as ComponentProps<typeof AccountCredentialDialogs>
  return <AccountCredentialDialogs {...props} />
}

describe('AccountCredentialDialogs', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('keeps saying that a first password was set until the dialog closes', async () => {
    vi.useFakeTimers()
    vi.spyOn(api.authApi, 'setPassword').mockResolvedValue({ token: 't', user } as unknown as Awaited<ReturnType<typeof api.authApi.setPassword>>)
    render(<GoogleAccount />)
    fireEvent.change(screen.getByLabelText('New password'), { target: { value: 'a-long-password' } })
    fireEvent.change(screen.getByLabelText('Confirm new password'), { target: { value: 'a-long-password' } })
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Confirm' })) })
    expect(screen.getByText('Password set successfully.')).toBeVisible()
    expect(screen.getByRole('heading', { name: 'Set password' })).toBeVisible()
    expect(screen.queryByText(/Redirecting to login/)).toBeNull()
    act(() => { vi.advanceTimersByTime(1000) })
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})
