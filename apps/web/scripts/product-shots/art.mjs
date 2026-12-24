// Original pictures for the product screenshots: the shared game, camera rooms and server icons.
import { AVATAR_DRAWINGS } from '../../src/avatarDrawings.ts'

function random(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

const svg = (width, height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`
const gradient = (id, stops, vertical = true) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="${vertical ? 0 : 1}" y2="${vertical ? 1 : 0}">${stops.map(([offset, color, opacity = 1]) =>
    `<stop offset="${offset}" stop-color="${color}" stop-opacity="${opacity}"/>`).join('')}</linearGradient>`
const glow = (id, color, opacity = 1) =>
  `<radialGradient id="${id}"><stop offset="0" stop-color="${color}" stop-opacity="${opacity}"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></radialGradient>`

/** An app avatar drawing without its background, so it can stand in a scene. */
const figure = (id, x, y, size) =>
  `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 128 128">${AVATAR_DRAWINGS[id].replace(/^<svg[^>]*><rect[^>]*\/>/, '').replace(/<\/svg>$/, '')}</svg>`

/** A ridge line made by halving segments, closed at the bottom of the picture. */
function ridge(seed, base, height, rough = 0.52) {
  const next = random(seed)
  let points = [0, 1, 0.35, 0.9, 0.2].map((value) => value * next() * 2)
  let spread = 0.8
  for (let step = 0; step < 6; step += 1) {
    const finer = []
    points.forEach((value, index) => {
      finer.push(value)
      if (index < points.length - 1) finer.push((value + points[index + 1]) / 2 + (next() - 0.5) * spread)
    })
    points = finer
    spread *= rough
  }
  const at = points.map((value, index) => [index * 1920 / (points.length - 1), base - value * height])
  return { d: `M0 1080 ${at.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(' ')} L1920 1080Z`, at }
}

function pine(x, y, height, fill) {
  let d = `M${x - height * 0.03} ${y} h${height * 0.06} v${-height * 0.32} h${-height * 0.06}z`
  for (let tier = 0; tier < 5; tier += 1) {
    const top = y - height * (0.42 + tier * 0.145)
    const half = height * (0.25 - tier * 0.042)
    d += ` M${x - half} ${top + height * 0.28} L${x} ${top} L${x + half} ${top + height * 0.28} Q${x} ${top + height * 0.21} ${x - half} ${top + height * 0.28}Z`
  }
  return `<path d="${d}" fill="${fill}"/>`
}

const hudText = (x, y, size, text, extra = '') =>
  `<text x="${x}" y="${y}" font-family="Inter, 'Segoe UI', sans-serif" font-size="${size}" font-weight="700" fill="#fff" ${extra}>${text}</text>`

/** The co-op game kai shares. `squad` is [[name, drawing id, health 0-1], ...]. */
export function gameScene(squad) {
  const next = random(11)
  const layers = [
    [ridge(5, 640, 210), '#c8698a', 0.75],
    [ridge(21, 720, 200), '#94507f', 0.9],
    [ridge(8, 800, 170), '#5f3a6e', 1],
    [ridge(33, 880, 120), '#3b2a57', 1],
  ]
  const mist = [690, 780, 860].map((y) => `<rect y="${y}" width="1920" height="150" fill="url(#mist)"/>`)
  let mountains = ''
  layers.forEach(([line, fill, opacity], index) => {
    mountains += `<path d="${line.d}" fill="${fill}" opacity="${opacity}"/>`
    if (index >= 2) {
      for (const [x, y] of line.at.filter((_, point) => point % 2 === 0)) {
        mountains += pine(x + next() * 16, y + 14, (index === 2 ? 46 : 92) * (0.7 + next() * 0.7), index === 2 ? '#54336a' : '#33244f')
      }
    }
    mountains += mist[index] ?? ''
  })
  const ground = 'M0 1080 V965 Q260 890 560 915 T1010 860 Q1240 822 1440 868 T1920 900 V1080Z'
  let front = ''
  for (const [x, y, height] of [[60, 985, 420], [205, 960, 300], [330, 940, 210], [1905, 950, 470], [1770, 925, 330], [1640, 905, 220]]) front += pine(x, y, height, '#1b1433')
  let grass = ''
  for (let index = 0; index < 170; index += 1) {
    const x = next() * 1920
    const y = 1080 - next() * 90
    grass += `<path d="M${x} ${y} q${4 - next() * 8} -16 ${8 - next() * 16} -${20 + next() * 18}" stroke="#2b1f49" stroke-width="3" fill="none"/>`
  }
  const fireflies = Array.from({ length: 34 }, () =>
    `<circle cx="${next() * 1920}" cy="${620 + next() * 400}" r="${2 + next() * 3}" fill="#ffe7a3" opacity="${0.4 + next() * 0.6}"/>`).join('')
  const stars = Array.from({ length: 90 }, () =>
    `<circle cx="${next() * 1920}" cy="${next() * 330}" r="${0.8 + next() * 1.7}" fill="#fff" opacity="${0.25 + next() * 0.6}"/>`).join('')
  const birds = [[560, 300, 1], [622, 334, 0.8], [505, 345, 0.7], [690, 296, 0.6]].map(([x, y, scale]) =>
    `<path d="M0 0 q12 -14 24 0 q12 -14 24 0" transform="translate(${x} ${y}) scale(${scale})" stroke="#4a2a5e" stroke-width="4" fill="none" stroke-linecap="round"/>`).join('')

  // The party around a campfire on the ridge.
  const party = squad.map(([, id], index) => {
    const x = [640, 805, 1085, 1240][index]
    const y = [772, 742, 716, 706][index]
    return `<ellipse cx="${x + 72}" cy="${y + 158}" rx="66" ry="12" fill="#0d0820" opacity=".55"/>`
      + `<path d="M${x + 30} ${y + 158} Q${x + 28} ${y + 98} ${x + 72} ${y + 96} Q${x + 116} ${y + 98} ${x + 114} ${y + 158}Z" fill="${['#c2553f', '#2f7f78', '#4a62b8', '#a8873b'][index]}"/>`
      + figure(id, x, y - 22, 144)
  }).join('')
  const fire = '<ellipse cx="1020" cy="880" rx="330" ry="150" fill="url(#fireglow)"/>'
    + '<path d="M978 884 l84 -20 M978 864 l84 20" stroke="#5a3626" stroke-width="13" stroke-linecap="round"/>'
    + '<path d="M1020 786 Q1062 832 1046 860 Q1036 878 1020 878 Q1002 878 994 860 Q982 834 1006 816 Q1010 828 1018 830 Q1026 812 1020 786Z" fill="#ff8a3c"/>'
    + '<path d="M1021 826 Q1041 850 1033 866 Q1027 876 1020 876 Q1010 876 1007 864 Q1004 850 1021 826Z" fill="#ffe08a"/>'

  const bars = squad.map(([name, id, health], index) => {
    const y = 700 + index * 60
    return `<svg x="48" y="${y}" width="46" height="46" viewBox="0 0 128 128"><clipPath id="face${index}"><circle cx="64" cy="64" r="64"/></clipPath><g clip-path="url(#face${index})">${AVATAR_DRAWINGS[id].replace(/^<svg[^>]*>|<\/svg>$/g, '')}</g></svg>`
      + hudText(108, y + 19, 20, name)
      + `<rect x="108" y="${y + 28}" width="190" height="11" rx="5.5" fill="#000" opacity=".5"/><rect x="108" y="${y + 28}" width="${190 * health}" height="11" rx="5.5" fill="${health < 0.4 ? '#ff6b5f' : '#5fe0a0'}"/>`
  }).join('')
  const map = '<g transform="translate(1756 262)"><circle r="112" fill="#160f2c" opacity=".72"/><clipPath id="map"><circle r="104"/></clipPath><g clip-path="url(#map)">'
    + '<path d="M-110 30 Q-40 -30 10 10 T120 -20 V120 H-110Z" fill="#3f5d6b" opacity=".8"/><path d="M-110 70 Q-20 20 40 60 T120 50 V120 H-110Z" fill="#4f7f6a" opacity=".8"/>'
    + '<path d="M-60 96 Q-20 40 0 0 T54 -70" stroke="#ffe7a3" stroke-width="5" stroke-dasharray="10 9" fill="none"/></g>'
    + '<circle r="108" fill="none" stroke="#fff" stroke-width="4" opacity=".85"/><path d="M0 -15 L11 13 L0 6 L-11 13Z" fill="#fff"/><circle cx="54" cy="-70" r="10" fill="#ff8a3c" stroke="#fff" stroke-width="3"/></g>'
  const quest = '<rect x="48" y="118" width="404" height="112" rx="16" fill="#160f2c" opacity=".62"/>'
    + hudText(72, 160, 21, 'CAMP AT THE RIDGE', 'letter-spacing="1.5" fill-opacity=".75"') + hudText(72, 202, 27, 'Keep the fire going  2/3')

  return svg(1920, 1080, `<defs>
    ${gradient('sky', [[0, '#241a4d'], [0.3, '#6a3278'], [0.52, '#d9607d'], [0.68, '#ffb072'], [1, '#ffd79a']])}
    ${gradient('mist', [[0, '#ffb98f', 0], [0.5, '#ffb98f', 0.34], [1, '#ffb98f', 0]])}
    ${gradient('land', [[0, '#2a1d49'], [1, '#120c25']])}
    ${glow('sun', '#fff0c2', 0.95)}${glow('fireglow', '#ff9a4a', 0.6)}</defs>
    <rect width="1920" height="1080" fill="url(#sky)"/>${stars}
    <circle cx="1180" cy="560" r="430" fill="url(#sun)"/><circle cx="1180" cy="560" r="120" fill="#fff3cf"/>
    ${birds}${mountains}${front}<path d="${ground}" fill="url(#land)"/>${grass}${fire}${party}${fireflies}${bars}${map}${quest}`)
}

/** What a member's camera shows: their drawing in a lit room, wearing headphones. */
export function cameraScene(id, { wall, light, shirt, prop }) {
  const props = {
    shelf: '<rect x="820" y="190" width="330" height="14" rx="4" fill="#0006"/>' + [['#e8a14c', 26, 110], ['#d9675f', 30, 126], ['#6fb7a8', 24, 96], ['#8f7ee0', 34, 118], ['#f1dcbc', 22, 104]].reduce(([out, x], [fill, width, height]) =>
      [`${out}<rect x="${x}" y="${190 - height}" width="${width}" height="${height}" rx="3" fill="${fill}"/>`, x + width + 6], ['', 850])[0]
      + '<path d="M1080 190 q-34 -70 -6 -112 M1080 190 q2 -70 22 -104 M1080 190 q30 -40 52 -62" stroke="#5fae78" stroke-width="11" fill="none" stroke-linecap="round"/><path d="M1056 150 h50 l-8 40 h-34z" fill="#c97a4a"/>',
    window: '<rect x="90" y="70" width="290" height="330" rx="12" fill="#1a2350"/><circle cx="300" cy="140" r="30" fill="#fff3cf"/><path d="M90 340 l60 -50 50 30 70 -70 110 90 v48 a12 12 0 0 1 -12 12 h-266 a12 12 0 0 1 -12 -12z" fill="#2e3a78"/><path d="M235 70 v330 M90 235 h290" stroke="#f1dcbc" stroke-width="10"/><rect x="90" y="70" width="290" height="330" rx="12" fill="none" stroke="#f1dcbc" stroke-width="14"/>',
    lights: '<path d="M-10 70 Q200 190 420 90 T860 100 T1300 60" stroke="#0005" stroke-width="5" fill="none"/>' + [[60, 106], [180, 141], [310, 128], [430, 88], [560, 62], [700, 66], [840, 96], [980, 116], [1120, 108], [1230, 82]].map(([x, y], index) =>
      `<circle cx="${x}" cy="${y + 14}" r="34" fill="${['#ffd37a', '#ff9d8a', '#9fe0c8'][index % 3]}" opacity=".22"/><circle cx="${x}" cy="${y + 14}" r="12" fill="${['#ffd37a', '#ff9d8a', '#9fe0c8'][index % 3]}"/>`).join(''),
  }
  return svg(1280, 720, `<defs>${gradient('wall', wall.map((color, index) => [index, color]))}${glow('light', light, 0.75)}</defs>
    <rect width="1280" height="720" fill="url(#wall)"/>${props[prop]}<circle cx="640" cy="330" r="560" fill="url(#light)"/>
    <path d="M330 720 Q330 560 520 540 H760 Q950 560 950 720Z" fill="${shirt}"/><path d="M540 540 Q640 610 740 540 L722 520 H558Z" fill="#0003"/>
    ${figure(id, 340, 20, 600)}
    <path d="M438 372 Q420 120 640 112 Q860 120 842 372" fill="none" stroke="#1c2036" stroke-width="26" stroke-linecap="round"/>
    <rect x="404" y="318" width="62" height="122" rx="30" fill="#262c49"/><rect x="814" y="318" width="62" height="122" rx="30" fill="#262c49"/>
    <path d="M436 430 Q440 540 548 548" stroke="#1c2036" stroke-width="12" fill="none"/><rect x="540" y="534" width="50" height="26" rx="13" fill="#262c49"/>`)
}

const icon = (from, to, body) => svg(256, 256, `<defs>${gradient('bg', [[0, from], [1, to]])}</defs><rect width="256" height="256" fill="url(#bg)"/>${body}`)
export const SERVER_ICONS = {
  campfire: icon('#3a2a6b', '#c95a6e', '<circle cx="128" cy="150" r="86" fill="#ffb072" opacity=".28"/><path d="M128 44 Q196 118 172 166 Q158 194 128 194 Q96 194 84 166 Q66 124 104 92 Q110 114 124 118 Q138 86 128 44Z" fill="#ff8a3c"/><path d="M130 116 Q160 150 148 176 Q142 190 128 190 Q112 190 108 172 Q104 150 130 116Z" fill="#ffe08a"/><path d="M72 214 l112 -26 M72 188 l112 26" stroke="#4a2b22" stroke-width="16" stroke-linecap="round"/>'),
  film: icon('#1f6f78', '#153a5b', '<rect x="54" y="106" width="148" height="92" rx="12" fill="#f6efe0"/><g transform="rotate(-12 54 100)"><rect x="54" y="66" width="148" height="32" rx="6" fill="#f6efe0"/><path d="M74 66 l-14 32 h26 l14 -32z M126 66 l-14 32 h26 l14 -32z M178 66 l-14 32 h26 l12 -28z" fill="#153a5b"/></g><path d="M112 128 l40 24 -40 24z" fill="#e8743b"/>'),
  code: icon('#4b57c4', '#7b3fb0', '<path d="M96 84 L52 128 L96 172 M160 84 L204 128 L160 172 M144 66 L112 190" stroke="#fff" stroke-width="18" fill="none" stroke-linecap="round" stroke-linejoin="round"/>'),
  music: icon('#e0a13a', '#cf5b4b', '<path d="M100 184 V76 L188 58 V166" stroke="#fff" stroke-width="16" fill="none" stroke-linejoin="round"/><ellipse cx="80" cy="184" rx="26" ry="20" fill="#fff"/><ellipse cx="168" cy="166" rx="26" ry="20" fill="#fff"/>'),
}
