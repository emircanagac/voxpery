// Shared by ComparePage and the static fallback in compare.html (see compareStaticHtml.test.ts).
// Every row is checked against the linked sources, on the dates in CHECKED_NOTE.
export const INTRO = 'Voice, chat and screen sharing for your friend group, on a server you own.'
export const CHECKED_NOTE = 'Installer sizes and desktop engines were last checked on December 26, 2026, the other rows on October 23, 2026 (Stoat: November 15, 2026).'
/** Which downloads the installer sizes are from. */
export const INSTALLER_NOTE = 'Installer sizes are the 64-bit Windows downloads from each official site or release page: Voxpery 1.1.0, Stoat 1.7.0 and Zulip 5.14.3 (.msi) on December 26, 2026; Discord and Element on October 23, 2026.'

export const comparison = [
  {
    feature: 'Price',
    voxpery: 'Free, no paid tier',
    discord: 'Free; Nitro subscription raises limits',
    stoat: 'Free, no paid tier yet',
    element: 'Free app; paid hosting plans',
    zulip: 'Free cloud plan; paid plans',
  },
  {
    feature: 'Open source',
    voxpery: 'AGPL-3.0 source',
    discord: 'Proprietary service',
    stoat: 'AGPL-3.0 source',
    element: 'Open source',
    zulip: 'Open source',
  },
  {
    feature: 'Self-hosting',
    voxpery: 'Docker deployment',
    discord: 'No official server option',
    stoat: 'Docker Compose; official apps mostly stoat.chat only',
    element: 'Matrix homeserver',
    zulip: 'Supported',
  },
  {
    feature: 'Voice and screen sharing',
    voxpery: 'Built-in voice and screen sharing',
    discord: 'Built in',
    stoat: 'Voice chat',
    element: 'Element Call',
    zulip: 'Via a call provider',
  },
  {
    feature: 'Windows installer',
    voxpery: '12.2 MB',
    discord: '146 MB',
    stoat: '154 MB',
    element: '220 MB',
    zulip: '129 MB',
  },
  {
    feature: 'Desktop engine',
    voxpery: 'System webview (Tauri)',
    discord: 'Bundled Chromium (Electron); new Rust app in early access for Nitro',
    stoat: 'Bundled Chromium (Electron)',
    element: 'Bundled Chromium (Electron)',
    zulip: 'Bundled Chromium (Electron)',
  },
  {
    feature: 'Desktop platforms',
    voxpery: 'Windows, macOS, Linux',
    discord: 'Windows, macOS, Linux',
    stoat: 'Windows, macOS, Linux',
    element: 'Windows, macOS, Linux',
    zulip: 'Windows, macOS, Linux',
  },
  {
    feature: 'Mobile',
    voxpery: 'Installable web app; no store app yet',
    discord: 'iOS and Android apps',
    stoat: 'Android app (beta); iOS web app',
    element: 'iOS and Android apps',
    zulip: 'iOS and Android apps',
  },
  {
    feature: 'End-to-end encrypted messages',
    voxpery: 'Not yet',
    discord: 'No (calls only)',
    stoat: '—',
    element: 'Yes, by default',
    zulip: 'No',
  },
  {
    feature: 'Integrations',
    voxpery: 'No app directory yet',
    discord: 'App Directory',
    stoat: 'Bot API',
    element: 'Widgets and bridges',
    zulip: 'Bots and integrations',
  },
]

export const advantages = [
  {
    title: 'Light on your computer',
    text: 'The Windows installer is 12.2 MB. The app uses the web view your computer already has instead of bringing a whole browser along.',
  },
  {
    title: 'One account everywhere',
    text: 'Use it in the browser or in apps for Windows, macOS and Linux (.deb, .rpm, Flatpak), and install it as a web app on your phone.',
  },
  {
    title: 'Free, without ads or tracking',
    text: 'No paid tier, no ads and no analytics cookies. Images from other websites load through Voxpery, so those sites do not see your IP address.',
  },
  {
    title: 'Chat and calls together',
    text: 'Text channels, direct messages, voice, camera and screen sharing in one app.',
  },
  {
    title: 'Open to inspection',
    text: 'All of the code is public under AGPL-3.0, so anyone can check what the app does with your data.',
  },
  {
    title: 'Your data, your choice',
    text: 'Use voxpery.com or run the same stack on your own server with Docker. Export your data or delete your account at any time.',
  },
]
