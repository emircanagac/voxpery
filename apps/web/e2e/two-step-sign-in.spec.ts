import { expect, test, type Page } from '@playwright/test'
import { createMockCoreState, installMockCoreApi, TWO_STEP_APP_CODE, TWO_STEP_CHALLENGE } from './mock-core-api'

async function openSignIn(page: Page, path = '/login', signedIn = false) {
  const state = createMockCoreState()
  state.twoStep = { enabled: true, recoveryCodes: ['4kf7-m2qp'] }
  await installMockCoreApi(page, state)
  if (!signedIn) {
    state.authenticated = false
    await page.addInitScript(() => localStorage.removeItem('voxpery-auth'))
  }
  await page.goto(path)
  return state
}

async function signInWithPassword(page: Page) {
  await page.getByLabel('Email or Username').fill('someone')
  await page.getByLabel('Password').fill('correct-password')
  await page.getByRole('button', { name: 'Sign In' }).click()
}

test.describe('Two-step sign-in @core', () => {
  test('asks for the code after the password and returns to the page the visitor wanted', async ({ page }) => {
    const state = await openSignIn(page, '/login?redirect=%2Fsocial%2Fdm')
    await signInWithPassword(page)
    const code = page.getByLabel('6-digit code')
    await expect(code).toBeFocused()
    expect(state.authenticated).toBe(false)

    await code.fill('000000')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('alert')).toContainText('This code is wrong or was already used')
    await expect(code).toHaveValue('')
    await code.fill(TWO_STEP_APP_CODE)
    await code.press('Enter')
    await expect(page).toHaveURL(/\/social/)
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
    // The used challenge does not stay behind the back button.
    await page.goBack()
    await expect(page.getByLabel('6-digit code')).toHaveCount(0)
  })

  test('takes a recovery code, and can go back to the password', async ({ page }) => {
    const state = await openSignIn(page)
    await signInWithPassword(page)
    await page.getByRole('button', { name: 'Back to sign in' }).click()
    await expect(page.getByLabel('Password')).toBeVisible()
    await signInWithPassword(page)
    await page.getByRole('button', { name: 'Lost your phone? Use a recovery code' }).click()
    await expect(page.getByLabel('Recovery code')).toBeFocused()
    await page.getByLabel('Recovery code').fill('4kf7-m2qp')
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
    expect(state.twoStep.recoveryCodes).toEqual([])
  })

  test('asks for the code after Google, and starts over when that took too long', async ({ page }) => {
    await openSignIn(page, `/login?redirect=%2Fsocial%2Fdm#two_step=${'b'.repeat(32)}`)
    await page.getByLabel('6-digit code').fill(TWO_STEP_APP_CODE)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page.getByRole('alert')).toContainText('This sign-in is no longer valid. Please sign in again.')
    await expect(page.getByLabel('Password')).toBeVisible()
    await expect(page).toHaveURL(/\/login\?redirect=%2Fsocial%2Fdm$/)
  })

  test('asks somebody who is signed in and signs in with Google again', async ({ page }) => {
    await openSignIn(page, `/login?redirect=%2Fsocial%2Fdm#two_step=${TWO_STEP_CHALLENGE}`, true)
    await page.getByLabel('6-digit code').fill(TWO_STEP_APP_CODE)
    await page.getByRole('button', { name: 'Continue' }).click()
    await expect(page).toHaveURL(/\/social/)
    await expect(page.getByRole('button', { name: 'Settings' })).toBeVisible()
  })
})
