import { randomBytes, randomInt, randomUUID } from 'node:crypto'
import { expect, test, type Browser, type Page } from '@playwright/test'

const API = 'http://127.0.0.1:3101'

interface Account { page: Page; username: string; password: string }

/** A page in its own browser context, on its own client address like a real visitor. */
async function newVisitor(browser: Browser): Promise<Page> {
  const context = await browser.newContext()
  // The server allows five new accounts per address an hour; it trusts this header only from
  // the loopback proxy set in playwright.live.config.ts.
  const address = `198.18.${randomInt(256)}.${randomInt(1, 255)}`
  await context.route(`${API}/api/auth/register`, route =>
    route.continue({ headers: { ...route.request().headers(), 'x-forwarded-for': address } }))
  return context.newPage()
}

async function fillSignUp(page: Page, label: string) {
  const username = `${label}${randomUUID().slice(0, 8)}`
  const password = randomBytes(12).toString('hex')
  await page.getByLabel('Username', { exact: true }).fill(username)
  await page.getByLabel('Email', { exact: true }).fill(`${username}@example.com`)
  await page.getByLabel('Password', { exact: true }).fill(password)
  await page.getByLabel('Confirm password', { exact: true }).fill(password)
  await expect(page.getByRole('checkbox')).toHaveCount(2)
  for (const checkbox of await page.getByRole('checkbox').all()) await checkbox.check()
  await page.getByRole('button', { name: 'Sign Up', exact: true }).click()
  return { username, password }
}

/** A new account in its own browser context, signed in on the Social page. */
async function signUp(browser: Browser, label: string): Promise<Account> {
  const page = await newVisitor(browser)
  await page.goto('/register')
  const account = await fillSignUp(page, label)
  await expect(page).toHaveURL(/\/servers/)
  await page.goto('/social')
  return { page, ...account }
}

/** Calls the API from the page, so the session cookie and Origin are the browser's own. */
async function api(page: Page, method: string, path: string, body?: unknown) {
  return page.evaluate(async ({ url, method, body }) => {
    const response = await fetch(url, {
      method,
      credentials: 'include',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: response.status, json: await response.json().catch(() => null) }
  }, { url: `${API}${path}`, method, body })
}

const composer = (page: Page) => page.locator('textarea.message-input:visible')

async function say(page: Page, text: string) {
  await composer(page).fill(text)
  await composer(page).press('Enter')
}

const message = (page: Page, text: string) => page.locator('[data-message-id]').filter({ hasText: text })

const serverHeader = (page: Page) => page.locator('.channel-header-server:visible')

/** The owner creates a server in the app; returns its ids and invite code. */
async function createServer(owner: Page, name: string) {
  await owner.getByRole('button', { name: 'Add a server', exact: true }).click()
  await owner.getByRole('menuitem', { name: 'Create a server' }).click()
  const dialog = owner.getByRole('dialog', { name: 'Create your server', exact: true })
  await dialog.getByPlaceholder('My Awesome Server').fill(name)
  await dialog.getByRole('button', { name: 'Create server', exact: true }).click()
  await owner.getByRole('button', { name, exact: true }).click()
  await expect(serverHeader(owner)).toHaveText(name)
  const servers = (await api(owner, 'GET', '/api/servers')).json as Array<{ id: string; name: string; invite_code: string }>
  const server = servers.find(entry => entry.name === name)!
  const channels = (await api(owner, 'GET', `/api/servers/${server.id}/channels`)).json as Array<{ id: string; channel_type: string }>
  return { ...server, textChannelId: channels.find(channel => channel.channel_type === 'text')!.id }
}

async function joinByInvite(page: Page, inviteCode: string, serverName: string) {
  await page.goto(`/invite/${inviteCode}`)
  await page.getByRole('button', { name: 'Join server', exact: true }).click()
  await expect(serverHeader(page)).toHaveText(serverName)
}

async function openGeneral(page: Page) {
  await page.getByRole('button', { name: 'Text channel general', exact: true }).click()
  await expect(composer(page)).toBeEnabled()
}

test('an account signs up, stays signed in after a reload, signs out and signs back in', async ({ browser }) => {
  const { page, username, password } = await signUp(browser, 'login')
  await page.reload()
  await expect(page).toHaveURL(/\/social/)

  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('dialog', { name: 'Settings', exact: true }).getByRole('button', { name: 'Log out' }).click()
  await expect(page).toHaveURL(/\/login/)
  expect((await api(page, 'GET', '/api/servers')).status).toBe(401)

  const signIn = async (secret: string) => {
    await page.getByLabel('Email or Username').fill(username)
    await page.getByLabel('Password', { exact: true }).fill(secret)
    await page.getByRole('button', { name: 'Sign In', exact: true }).click()
  }
  await signIn('not-the-password')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page).toHaveURL(/\/login/)
  await signIn(password)
  await expect(page).toHaveURL(/\/servers/)
})

test('two people become friends and talk in a direct message', async ({ browser }) => {
  const alice = await signUp(browser, 'alice')
  const bob = await signUp(browser, 'bob')

  await alice.page.getByRole('button', { name: 'Add friend', exact: true }).click()
  await alice.page.getByPlaceholder('Enter username').fill(bob.username)
  await alice.page.getByRole('button', { name: 'Send Request' }).click()
  await expect(alice.page.getByText('Friend request sent.')).toBeVisible()

  await bob.page.getByRole('button', { name: /^Requests/ }).click()
  await bob.page.getByRole('button', { name: `Accept friend request from ${alice.username}` }).click()
  await bob.page.getByRole('button', { name: 'All', exact: true }).click()
  await bob.page.getByRole('button', { name: `Message ${alice.username}`, exact: true }).click()
  await say(bob.page, 'hello alice')

  await alice.page.getByRole('button', { name: 'All', exact: true }).click()
  await alice.page.getByRole('button', { name: `Message ${bob.username}`, exact: true }).click()
  await expect(message(alice.page, 'hello alice')).toBeVisible()
  await say(alice.page, 'hello bob')
  await expect(message(bob.page, 'hello bob')).toBeVisible()

  await bob.page.reload()
  await expect(message(bob.page, 'hello alice')).toBeVisible()
  await expect(message(bob.page, 'hello bob')).toBeVisible()
})

test('a visitor signs up from an invite and joins the server', async ({ browser }) => {
  const owner = await signUp(browser, 'owner')
  const server = await createServer(owner.page, 'Invite Guild')

  const page = await newVisitor(browser)
  await page.goto(`/invite/${server.invite_code}`)
  await expect(page.getByText('Invite Guild')).toBeVisible()
  await page.getByRole('button', { name: 'Create account' }).click()
  const guest = await fillSignUp(page, 'guest')
  await page.getByRole('button', { name: 'Join server', exact: true }).click()
  await expect(serverHeader(page)).toHaveText('Invite Guild')
  await expect(owner.page.getByRole('button', { name: `View profile for ${guest.username}` })).toBeVisible()
})

test('channel messages, edits and deletions reach the other member', async ({ browser }) => {
  const owner = await signUp(browser, 'owner')
  const member = await signUp(browser, 'member')
  const server = await createServer(owner.page, 'Message Guild')
  await joinByInvite(member.page, server.invite_code, server.name)
  await openGeneral(owner.page)
  await openGeneral(member.page)

  await say(member.page, 'first draft')
  await expect(message(owner.page, 'first draft')).toBeVisible()

  const own = message(member.page, 'first draft')
  await own.hover()
  await own.getByRole('button', { name: 'Edit', exact: true }).click()
  const editor = member.page.getByRole('textbox', { name: 'Edit message' })
  await editor.fill('final version')
  await editor.press('Enter')
  await expect(message(owner.page, 'final version')).toBeVisible()
  await expect(message(owner.page, 'first draft')).toHaveCount(0)

  const edited = message(member.page, 'final version')
  await edited.hover()
  await edited.getByRole('button', { name: 'More message actions' }).click()
  await member.page.getByRole('menuitem', { name: 'Delete message' }).click()
  await member.page.getByRole('dialog', { name: 'Delete this message?' }).getByRole('button', { name: 'Delete message', exact: true }).click()
  await expect(message(owner.page, 'final version')).toHaveCount(0)

  await say(owner.page, 'still here after a reload')
  await member.page.reload()
  await expect(message(member.page, 'still here after a reload')).toBeVisible()
  await expect(message(member.page, 'final version')).toHaveCount(0)
})

test('taking away a permission and kicking a member work at once and on the server', async ({ browser }) => {
  const owner = await signUp(browser, 'owner')
  const member = await signUp(browser, 'member')
  const server = await createServer(owner.page, 'Permission Guild')
  await joinByInvite(member.page, server.invite_code, server.name)
  await openGeneral(member.page)
  const send = () => api(member.page, 'POST', `/api/messages/${server.textChannelId}`, { content: 'around the app' })
  expect((await send()).status).toBe(200)

  const roles = (await api(owner.page, 'GET', `/api/servers/${server.id}/roles?include_system=true`)).json as Array<{ id: string; name: string }>
  const everyone = roles.find(role => role.name.toLowerCase() === 'everyone')!
  const SEND_MESSAGES = 1 << 7
  const denied = await api(owner.page, 'PUT', `/api/channels/${server.textChannelId}/overrides/${everyone.id}`, { allow: 0, deny: SEND_MESSAGES })
  expect(denied.status).toBe(200)
  await expect(member.page.getByPlaceholder("You don't have permission to send messages in #general")).toBeDisabled()
  expect((await send()).status).toBe(403)

  const me = (await api(member.page, 'GET', '/api/auth/me')).json as { id: string }
  const kicked = await api(owner.page, 'DELETE', `/api/servers/${server.id}/members/${me.id}`)
  expect(kicked.status).toBe(200)
  await expect(member.page.locator(`.server-icon[data-server-id="${server.id}"]`)).toHaveCount(0)
  expect((await api(member.page, 'GET', `/api/messages/${server.textChannelId}`)).status).toBe(403)
})
