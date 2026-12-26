import { invoke } from '@tauri-apps/api/core'
import '@fontsource-variable/inter/index.css'
import './styles/share-bar.css'
import { getLanguage, t } from './i18n'

/**
 * Page of the small window that the Windows desktop app shows while the user shares a screen or
 * window (apps/desktop/src-tauri/src/share_bar.rs). The app shows it once it reports its size.
 */

const FONT_WAIT_MS = 1000

export function shareBarText(search: string): string {
  const params = new URLSearchParams(search)
  const audio = params.get('audio') === '1'
  if (params.get('source') === 'window') {
    return audio ? t('Voxpery is sharing a window and its audio') : t('Voxpery is sharing a window')
  }
  return audio ? t('Voxpery is sharing your screen and audio') : t('Voxpery is sharing your screen')
}

async function start(bar: HTMLElement) {
  document.documentElement.lang = getLanguage()
  bar.querySelector('.share-bar-text')!.textContent = shareBarText(window.location.search)
  const stop = bar.querySelector<HTMLButtonElement>('.share-bar-stop')!
  const hide = bar.querySelector<HTMLButtonElement>('.share-bar-hide')!
  stop.textContent = t('Stop sharing')
  hide.textContent = t('Hide')
  stop.addEventListener('click', () => void invoke('desktop_share_bar_stop'))
  hide.addEventListener('click', () => void invoke('desktop_close_share_bar'))
  document.addEventListener('contextmenu', (event) => event.preventDefault())

  // The window is as wide as the text, which changes when the font arrives.
  await Promise.race([
    Promise.all([500, 600].map((weight) => document.fonts.load(`${weight} 14px "Inter Variable"`, bar.textContent ?? ''))),
    new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS)),
  ]).catch(() => undefined)
  const { width, height } = bar.getBoundingClientRect()
  await invoke('desktop_share_bar_ready', {
    share: Number(new URLSearchParams(window.location.search).get('share')),
    width: Math.ceil(width * window.devicePixelRatio),
    height: Math.ceil(height * window.devicePixelRatio),
  })
}

const bar = document.querySelector<HTMLElement>('.share-bar')
if (bar) void start(bar)
