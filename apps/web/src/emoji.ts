import { t } from './i18n'
export type EmojiOption = {
  emoji: string
  label: string
  keywords: string[]
  /** Names typed between colons, such as `smile`; the first one is shown. */
  shortcodes?: string[]
}

export type EmojiCategory = {
  id: string
  label: string
  icon: string
  emojis: EmojiOption[]
}

export type GifOption = {
  id: string
  label: string
  url: string
  previewUrl?: string
  width?: number
  height?: number
  keywords: string[]
}

export function dedupeEmojiOptions(options: EmojiOption[]): EmojiOption[] {
  const seen = new Set<string>()
  return options.filter((entry) => {
    if (seen.has(entry.emoji)) return false
    seen.add(entry.emoji)
    return true
  })
}

function dedupeGifOptions(options: GifOption[]): GifOption[] {
  const seen = new Set<string>()
  return options.filter((entry) => {
    const mediaKey = entry.url.trim().toLowerCase()
    if (!mediaKey || seen.has(mediaKey)) return false
    seen.add(mediaKey)
    return true
  })
}

function item(emoji: string, label: string, keywords: string[] = []): EmojiOption {
  return { emoji, label, keywords }
}

export const EMOJI_REACTION_OPTIONS: EmojiOption[] = [
  item('👍', 'thumbs up', ['approve']),
  item('❤️', 'red heart', ['love']),
  item('😂', 'face with tears of joy', ['lol']),
  item('🔥', 'fire', ['lit']),
  item('🎉', 'party popper', ['party']),
  item('👏', 'clapping hands', ['applause']),
  item('🙏', 'folded hands', ['thanks']),
  item('🥳', 'partying face', ['celebration']),
  item('😮', 'face with open mouth', ['wow']),
  item('😢', 'crying face', ['sad']),
  item('😭', 'loudly crying face', ['sad']),
  item('🤔', 'thinking face', ['hmm']),
  item('👀', 'eyes', ['watching']),
  item('💯', 'hundred points', ['perfect']),
  item('✅', 'check mark button', ['done']),
  item('❌', 'cross mark', ['no']),
]

export const GIF_OPTIONS: GifOption[] = [
  {
    id: 'celebration',
    label: t('Celebration'),
    url: 'https://media.giphy.com/media/26u4cqiYI30juCOGY/giphy.gif',
    keywords: ['party', 'celebrate', 'yay'],
  },
  {
    id: 'thumbs-up',
    label: t('Thumbs up'),
    url: 'https://media.giphy.com/media/111ebonMs90YLu/giphy.gif',
    keywords: ['ok', 'approve', 'yes'],
  },
  {
    id: 'laughing',
    label: t('Laughing'),
    url: 'https://media.giphy.com/media/10JhviFuU2gWD6/giphy.gif',
    keywords: ['lol', 'funny', 'haha'],
  },
  {
    id: 'mind-blown',
    label: t('Mind blown'),
    url: 'https://media.giphy.com/media/3o7TKtnuHOHHUjR38Y/giphy.gif',
    keywords: ['wow', 'shocked'],
  },
  {
    id: 'applause',
    label: t('Applause'),
    url: 'https://media.giphy.com/media/l3q2XhfQ8oCkm1Ts4/giphy.gif',
    keywords: ['clap', 'nice', 'great'],
  },
  {
    id: 'facepalm',
    label: t('Facepalm'),
    url: 'https://media.giphy.com/media/TJawtKM6OCKkvwCIqX/giphy.gif',
    keywords: ['oops', 'fail'],
  },
  {
    id: 'cat-typing',
    label: t('Cat typing'),
    url: 'https://media.giphy.com/media/JIX9t2j0ZTN9S/giphy.gif',
    keywords: ['cat', 'typing', 'work'],
  },
  {
    id: 'thumbs-up-loop',
    label: t('Approved'),
    url: 'https://media.giphy.com/media/ICOgUNjpvO0PC/giphy.gif',
    keywords: ['approve', 'ok', 'yes'],
  },
  {
    id: 'cheers',
    label: t('Cheers'),
    url: 'https://media.giphy.com/media/3oEjHV0z8S7WM4MwnK/giphy.gif',
    keywords: ['cheers', 'drink', 'celebrate'],
  },
  {
    id: 'wave-hi',
    label: t('Wave'),
    url: 'https://media.giphy.com/media/xT9IgG50Fb7Mi0prBC/giphy.gif',
    keywords: ['hello', 'wave', 'hi'],
  },
  {
    id: 'wow-shock',
    label: t('Shocked'),
    url: 'https://media.giphy.com/media/3kzJvEciJa94SMW3hN/giphy.gif',
    keywords: ['shock', 'wow', 'surprised'],
  },
  {
    id: 'clap-fast',
    label: t('Clapping'),
    url: 'https://media.giphy.com/media/l0MYt5jPR6QX5pnqM/giphy.gif',
    keywords: ['clap', 'nice', 'great'],
  },
  {
    id: 'crying',
    label: t('Crying'),
    url: 'https://media.giphy.com/media/OPU6wzx8JrHna/giphy.gif',
    keywords: ['sad', 'cry', 'tears'],
  },
  {
    id: 'hearts',
    label: t('Hearts'),
    url: 'https://media.giphy.com/media/5GoVLqeAOo6PK/giphy.gif',
    keywords: ['love', 'heart', 'cute'],
  },
  {
    id: 'mindblown-2',
    label: t('Mind blown 2'),
    url: 'https://media.giphy.com/media/xUPGcguWZHRC2HyBRS/giphy.gif',
    keywords: ['mind', 'blown', 'wow'],
  },
  {
    id: 'salute',
    label: t('Salute'),
    url: 'https://media.giphy.com/media/13CoXDiaCcCoyk/giphy.gif',
    keywords: ['respect', 'salute', 'ok'],
  },
  {
    id: 'thank-you',
    label: t('Thank you'),
    url: 'https://media.giphy.com/media/3oEdva9BUHPIs2SkGk/giphy.gif',
    keywords: ['thanks', 'grateful'],
  },
  {
    id: 'dance',
    label: t('Dance'),
    url: 'https://media.giphy.com/media/3o7TKVSE5isogWqnwk/giphy.gif',
    keywords: ['dance', 'party', 'happy'],
  },
  {
    id: 'excited',
    label: t('Excited'),
    url: 'https://media.giphy.com/media/oF5oUYTOhvFnO/giphy.gif',
    keywords: ['excited', 'happy', 'yay'],
  },
  {
    id: 'nope',
    label: t('Nope'),
    url: 'https://media.giphy.com/media/jnQYWZ0T4mkhCmkzcn/giphy.gif',
    keywords: ['no', 'deny', 'reject'],
  },
  {
    id: 'yes',
    label: t('Yes'),
    url: 'https://media.giphy.com/media/l4FGpP4lxGGgK5CBW/giphy.gif',
    keywords: ['yes', 'approve', 'agree'],
  },
  {
    id: 'suspicious',
    label: t('Suspicious'),
    url: 'https://media.giphy.com/media/a5viI92PAF89q/giphy.gif',
    keywords: ['sus', 'suspicious', 'hmm'],
  },
  {
    id: 'typing-fast',
    label: t('Typing fast'),
    url: 'https://media.giphy.com/media/ule4vhcY1xEKQ/giphy.gif',
    keywords: ['typing', 'busy', 'work'],
  },
  {
    id: 'celebrate-hard',
    label: t('Celebrate'),
    url: 'https://media.giphy.com/media/artj92V8o75VPL7AeQ/giphy.gif',
    keywords: ['celebrate', 'win', 'party'],
  },
  {
    id: 'love-you',
    label: t('Love you'),
    url: 'https://media.giphy.com/media/eHpWHuEUxHIre/giphy.gif',
    keywords: ['love', 'heart', 'cute'],
  },
  {
    id: 'facepalm-2',
    label: t('Facepalm 2'),
    url: 'https://media.giphy.com/media/3xz2BLBOt13X9AgjEA/giphy.gif',
    keywords: ['facepalm', 'oops', 'fail'],
  },
  {
    id: 'thumbs-up-cat',
    label: t('Cat thumbs up'),
    url: 'https://media.giphy.com/media/MDJ9IbxxvDUQM/giphy.gif',
    keywords: ['cat', 'approve', 'yes'],
  },
  {
    id: 'mindblown-3',
    label: t('Mind blown 3'),
    url: 'https://media.giphy.com/media/f9eYHQ8RZ4zfc4unXx/giphy.gif',
    keywords: ['wow', 'mindblown', 'shock'],
  },
  {
    id: 'laugh-cry',
    label: t('Laugh cry'),
    url: 'https://media.giphy.com/media/Q7ozWVYCR0nyW2rvPW/giphy.gif',
    keywords: ['laugh', 'funny', 'lol'],
  },
  {
    id: 'applause-2',
    label: t('Applause 2'),
    url: 'https://media.giphy.com/media/YRuFixSNWFVcXaxpmX/giphy.gif',
    keywords: ['applause', 'clap', 'great'],
  },
  {
    id: 'good-morning',
    label: t('Good morning'),
    url: 'https://media.giphy.com/media/3o7btXJrqLo5bbtQDm/giphy.gif',
    keywords: ['morning', 'hello', 'hi'],
  },
  {
    id: 'good-night',
    label: t('Good night'),
    url: 'https://media.giphy.com/media/l0HlBO7eyXzSZkJri/giphy.gif',
    keywords: ['night', 'sleep', 'bye'],
  },
  {
    id: 'angry',
    label: t('Angry'),
    url: 'https://media.giphy.com/media/11tTNkNy1SdXGg/giphy.gif',
    keywords: ['angry', 'rage', 'mad'],
  },
  {
    id: 'confused',
    label: t('Confused'),
    url: 'https://media.giphy.com/media/WRQBXSCnEFJIuxktnw/giphy.gif',
    keywords: ['confused', 'huh', 'what'],
  },
  {
    id: 'eyes-roll',
    label: t('Eye roll'),
    url: 'https://media.giphy.com/media/3oEjI67Egb8G9jqs3m/giphy.gif',
    keywords: ['eyeroll', 'annoyed', 'ugh'],
  },
  {
    id: 'nodding',
    label: t('Nodding'),
    url: 'https://media.giphy.com/media/l0HlvtIPzPdt2usKs/giphy.gif',
    keywords: ['yes', 'nod', 'agree'],
  },
  {
    id: 'shrug',
    label: t('Shrug'),
    url: 'https://media.giphy.com/media/26ufdipQqU2lhNA4g/giphy.gif',
    keywords: ['shrug', 'idk', 'whatever'],
  },
  {
    id: 'bravo',
    label: t('Bravo'),
    url: 'https://media.giphy.com/media/nbvFVPiEiJH6JOGIok/giphy.gif',
    keywords: ['bravo', 'clap', 'nice'],
  },
  {
    id: 'heart-eyes',
    label: t('Heart eyes'),
    url: 'https://media.giphy.com/media/1hqb8LwPS2xCNCpWH8/giphy.gif',
    keywords: ['love', 'heart', 'cute'],
  },
  {
    id: 'sleep',
    label: t('Sleep'),
    url: 'https://media.giphy.com/media/3orieQx8j0hL4l2F0Q/giphy.gif',
    keywords: ['sleep', 'tired', 'night'],
  },
  {
    id: 'coffee',
    label: t('Coffee'),
    url: 'https://media.giphy.com/media/l4FGI8GoTL7N4DsyI/giphy.gif',
    keywords: ['coffee', 'morning', 'work'],
  },
  {
    id: 'mic-drop',
    label: t('Mic drop'),
    url: 'https://media.giphy.com/media/15BuyagtKucHm/giphy.gif',
    keywords: ['micdrop', 'win', 'done'],
  },
  {
    id: 'ok-hand',
    label: 'OK',
    url: 'https://media.giphy.com/media/3o7abKhOpu0NwenH3O/giphy.gif',
    keywords: ['ok', 'good', 'approve'],
  },
  {
    id: 'blush',
    label: t('Blush'),
    url: 'https://media.giphy.com/media/xTiTnMhJTwNHChdTZS/giphy.gif',
    keywords: ['blush', 'cute', 'shy'],
  },
  {
    id: 'panic',
    label: t('Panic'),
    url: 'https://media.giphy.com/media/14ut8PhnIwzros/giphy.gif',
    keywords: ['panic', 'stress', 'scared'],
  },
  {
    id: 'peace-out',
    label: t('Peace out'),
    url: 'https://media.giphy.com/media/xUPGcjQ6dJEjH5uwMw/giphy.gif',
    keywords: ['bye', 'peace', 'later'],
  },
  {
    id: 'ship-it',
    label: t('Ship it'),
    url: 'https://media.giphy.com/media/13HgwGsXF0aiGY/giphy.gif',
    keywords: ['ship', 'done', 'approve'],
  },
  {
    id: 'lets-go',
    label: t('Let\'s go'),
    url: 'https://media.giphy.com/media/11ISwbgCxEzMyY/giphy.gif',
    keywords: ['go', 'hype', 'party'],
  },
  {
    id: 'loading',
    label: t('Loading'),
    url: 'https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif',
    keywords: ['loading', 'wait', 'thinking'],
  },
  {
    id: 'nailed-it',
    label: t('Nailed it'),
    url: 'https://media.giphy.com/media/5VKbvrjxpVJCM/giphy.gif',
    keywords: ['win', 'done', 'nice'],
  },
  {
    id: 'focus',
    label: t('Focus'),
    url: 'https://media.giphy.com/media/l0HlPystfePnAI3G8/giphy.gif',
    keywords: ['focus', 'math', 'confused'],
  },
  {
    id: 'well-played',
    label: t('Well played'),
    url: 'https://media.giphy.com/media/3o7aD2saalBwwftBIY/giphy.gif',
    keywords: ['well played', 'nice', 'win'],
  },
  {
    id: 'thinking-loop',
    label: t('Thinking loop'),
    url: 'https://media.giphy.com/media/l0HlNaQ6gWfllcjDO/giphy.gif',
    keywords: ['thinking', 'hmm', 'wait'],
  },
  {
    id: 'party-ready',
    label: t('Party ready'),
    url: 'https://media.giphy.com/media/26xBwdIuRJiAIqHwA/giphy.gif',
    keywords: ['party', 'ready', 'hype'],
  },
  {
    id: 'toast',
    label: t('Toast'),
    url: 'https://media.giphy.com/media/3o6Zt6ML6BklcajjsA/giphy.gif',
    keywords: ['cheers', 'celebrate', 'toast'],
  },
  {
    id: 'good-vibes',
    label: t('Good vibes'),
    url: 'https://media.giphy.com/media/l0Exk8EUzSLsrErEQ/giphy.gif',
    keywords: ['vibes', 'happy', 'nice'],
  },
  {
    id: 'confetti',
    label: t('Confetti'),
    url: 'https://media.giphy.com/media/26gsspfbt1HfVQ9va/giphy.gif',
    keywords: ['confetti', 'celebrate', 'party'],
  },
  {
    id: 'dramatic-nod',
    label: t('Dramatic nod'),
    url: 'https://media.giphy.com/media/l4FGuhL4U2WyjdkaY/giphy.gif',
    keywords: ['nod', 'agree', 'yes'],
  },
  {
    id: 'sparkle-win',
    label: t('Sparkle win'),
    url: 'https://media.giphy.com/media/3o7qE1YN7aBOFPRw8E/giphy.gif',
    keywords: ['sparkle', 'win', 'celebrate'],
  },
  {
    id: 'mind-blown-loop',
    label: t('Mind blown loop'),
    url: 'https://media.giphy.com/media/26BRBKqUiq586bRVm/giphy.gif',
    keywords: ['mind blown', 'wow', 'surprised'],
  },
]

export function filterGifOptions(query: string): GifOption[] {
  const normalized = query.trim().toLowerCase()
  const source = dedupeGifOptions(GIF_OPTIONS)
  if (!normalized) return source
  return source.filter((entry) =>
    entry.label.toLowerCase().includes(normalized) ||
    entry.keywords.some((keyword) => keyword.includes(normalized)),
  )
}
