/** Original drawings people can choose as their profile photo. Loaded only when the picker opens. */

const DARK = '#1d1b2e'
const pair = (draw: (side: -1 | 1) => string) => draw(-1) + draw(1)
const dot = (x: number, y: number, r: number, fill: string) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}"/>`
const oval = (x: number, y: number, rx: number, ry: number, fill: string, turn = 0) =>
  `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${fill}"${turn ? ` transform="rotate(${turn} ${x} ${y})"` : ''}/>`
const shape = (d: string, fill: string) => `<path d="${d}" fill="${fill}"/>`
const eyes = (y: number, dx: number, color = DARK, pupil?: string) => pair((side) =>
  dot(64 + side * dx, y, 6, color) + (pupil ? dot(64 + side * dx, y, 3, pupil) : '') + dot(66 + side * dx, y - 2, 2, '#fff'))
const smile = (y: number, color = DARK) =>
  `<path d="M54 ${y} q5 7 10 0 q5 7 10 0" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round"/>`
const drawing = (background: string, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="256" height="256"><rect width="128" height="128" fill="${background}"/>${body}</svg>`

export const AVATAR_DRAWINGS = {
  cat: drawing('#f3a953', shape('M30 30 L52 46 L34 66Z M98 30 L76 46 L94 66Z', '#4b4e69') + shape('M36 40 L48 48 L38 58Z M92 40 L80 48 L90 58Z', '#f2a7b5')
    + oval(64, 76, 38, 34, '#4b4e69') + oval(64, 88, 18, 13, '#f4efe6') + eyes(70, 17, '#f7d774', DARK) + shape('M60 81 h8 l-4 5z', '#f2a7b5') + smile(88)),
  panda: drawing('#63b7a4', pair((side) => dot(64 + side * 30, 42, 15, '#23243a')) + oval(64, 74, 40, 36, '#f8f6f1')
    + pair((side) => oval(64 + side * 18, 70, 12, 14, '#23243a', side * -20)) + eyes(70, 17, '#f8f6f1', '#23243a') + oval(64, 84, 6, 4, '#23243a') + smile(90)),
  rabbit: drawing('#8f7ee0', pair((side) => oval(64 + side * 16, 30, 10, 28, '#fdf3f5') + oval(64 + side * 16, 32, 5, 20, '#f5b5c5')) + oval(64, 80, 36, 32, '#fdf3f5')
    + eyes(76, 16) + pair((side) => dot(64 + side * 24, 88, 6, '#f9cfd9')) + shape('M60 85 h8 l-4 5z', '#e88aa2') + smile(92)),
  bear: drawing('#e07a72', pair((side) => dot(64 + side * 28, 44, 14, '#8a5a3c') + dot(64 + side * 28, 44, 7, '#d9a77d')) + oval(64, 76, 39, 35, '#8a5a3c')
    + oval(64, 89, 19, 14, '#e8c49d') + eyes(70, 17) + oval(64, 83, 7, 5, '#2c1a12') + smile(91, '#2c1a12')),
  frog: drawing('#4f8fd9', pair((side) => dot(64 + side * 22, 44, 16, '#7cc66a')) + oval(64, 78, 42, 32, '#7cc66a')
    + pair((side) => dot(64 + side * 22, 44, 10, '#fff') + dot(64 + side * 21, 45, 5, DARK))
    + '<path d="M42 82 q22 18 44 0" fill="none" stroke="#2f6b2a" stroke-width="4" stroke-linecap="round"/>'),
  penguin: drawing('#f0c6d0', oval(64, 74, 38, 40, '#39405f') + oval(64, 82, 27, 30, '#f8f6f1') + eyes(66, 13) + shape('M55 76 h18 l-9 11z', '#f5a53b')),
  koala: drawing('#a3c9a8', pair((side) => dot(64 + side * 32, 54, 18, '#9aa3b5') + dot(64 + side * 32, 54, 10, '#e6c6cf')) + oval(64, 74, 35, 33, '#9aa3b5')
    + eyes(70, 16) + oval(64, 82, 8, 11, '#33384a')),
  fox: drawing('#5b6fb5', shape('M28 26 L56 48 L32 70Z M100 26 L72 48 L96 70Z', '#e8743b') + shape('M35 38 L49 49 L37 60Z M93 38 L79 49 L91 60Z', '#3b2a35')
    + oval(64, 74, 38, 33, '#e8743b') + shape('M27 80 Q46 74 64 92 Q82 74 101 80 Q92 107 64 107 Q36 107 27 80Z', '#fbeee0') + eyes(70, 17) + oval(64, 90, 6, 4.5, '#3b2a35') + smile(95, '#3b2a35')),
  dog: drawing('#7bb8d4', oval(64, 74, 36, 36, '#f1dcbc') + pair((side) => oval(64 + side * 35, 66, 11, 26, '#a8693d', side * -12)) + oval(81, 68, 13, 15, '#d49a63')
    + eyes(70, 17) + oval(64, 90, 17, 13, '#fff8ec') + oval(64, 84, 8, 6, '#2c1a12') + '<path d="M59 97 h10 v5 a5 5 0 0 1 -10 0z" fill="#ec7f8c"/>' + smile(93, '#2c1a12')),
  owl: drawing('#3f7d6e', shape('M30 32 L56 44 L36 62Z M98 32 L72 44 L92 62Z', '#7a5842') + oval(64, 76, 38, 38, '#7a5842') + oval(64, 94, 22, 18, '#dfc3a0')
    + pair((side) => dot(64 + side * 17, 68, 16, '#f7ead6') + dot(64 + side * 17, 68, 9, '#f2b134') + dot(64 + side * 17, 68, 5, DARK) + dot(66 + side * 17, 66, 2, '#fff')) + shape('M57 78 h14 l-7 12z', '#e98f35')),
  pig: drawing('#9bd1a0', shape('M32 32 L56 46 L36 62Z M96 32 L72 46 L92 62Z', '#e88aa2') + oval(64, 76, 39, 35, '#f7b6c4') + eyes(68, 18) + oval(64, 84, 15, 11, '#ee95a9')
    + pair((side) => oval(64 + side * 6, 84, 2.6, 4, '#a84f66')) + '<path d="M55 100 q9 6 18 0" fill="none" stroke="#a84f66" stroke-width="3" stroke-linecap="round"/>'),
  lion: drawing('#6d5fa8', Array.from({ length: 12 }, (_, index) => {
    const angle = index * Math.PI / 6
    return dot(Math.round(64 + Math.cos(angle) * 36), Math.round(72 + Math.sin(angle) * 34), 14, index % 2 ? '#b9602a' : '#c97434')
  }).join('') + pair((side) => dot(64 + side * 27, 48, 9, '#f2b84f')) + oval(64, 74, 33, 31, '#f2b84f') + oval(64, 86, 16, 12, '#fbe6bf') + eyes(70, 15) + shape('M57 79 h14 l-7 8z', '#5b3420') + smile(88, '#5b3420')),
} as const

export type AvatarDrawingId = keyof typeof AVATAR_DRAWINGS

export const drawingUrl = (id: AvatarDrawingId) => `data:image/svg+xml,${encodeURIComponent(AVATAR_DRAWINGS[id])}`

/** The drawing as a PNG, which is saved like an uploaded photo (the server does not accept SVG). */
export async function renderDrawing(id: AvatarDrawingId): Promise<string> {
  const image = new Image()
  image.src = drawingUrl(id)
  await image.decode()
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Photo editing is unavailable in this browser')
  context.drawImage(image, 0, 0, 256, 256)
  return canvas.toDataURL('image/png')
}
