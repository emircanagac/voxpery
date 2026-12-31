/**
 * Finds the English texts passed to `t()` and `tRich()` in source code. Only plain
 * string literals count, so every text the interface can show is known before it is shown and can
 * be translated.
 */
const T_CALL = /(?<![\w.$])(?:t|tRich)\(\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g

/**
 * Server calls whose text reaches the user: errors, rate limits, disabled features, and the names
 * filled into messages such as "About me must be 190 characters or fewer".
 */
const SERVER_CALL = /\b(?:AppError::(?:NotFound|Forbidden|Validation|AttachmentRefused|Conflict|TooManyRequests|FeatureDisabled|ReauthenticationRequired)|feature_disabled|(enforce_rate_limit|validate_profile_text|validate_onboarding_text|normalize_moderation_reason|validate_stored_image_url|validate_external_image_url|proxy_remote_image_with_label))\(/g
/** The fixed `#[error("...")]` texts, errors given as plain strings, and answers that are whole sentences. */
const SERVER_TEXTS = [/#\[error\("([^"{}]*)"\)\]/g, /-> Result<\(\), &'static str> \{[^]*?\n\}/g, /"message":\s*"([^"]*\.)"/g, /\bmessage: if [^{]*\{[^}]*\} else \{[^}]*\}/g]
const RUST_TEXT = /"((?:[^"\\]|\\[^])*)"/g

const unescape = (text: string) => text.replace(/\\(['"\\])/g, '$1')

export function extractTranslationKeys(source: string): string[] {
    return [...source.matchAll(T_CALL)].map((match) => unescape(match[2]))
}

/** Files whose errors `classifyVoiceError` turns into notices; the toast translates the text it is given. */
export const VOICE_ERROR_SOURCE = /webrtc\/(?:voiceDiagnostics|useLiveKitVoice|hooks\/(?:useAudioEngine|useLocalMedia))\.ts$/
const VOICE_ERROR = /(?:\bthrow new Error\(\s*|\b(?:title|message):\s*(?:raw \|\| )?)(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g

/** Finds the texts of voice errors, which are passed on as plain strings before anyone calls `t()`. */
export function extractVoiceErrors(source: string): string[] {
    return [...source.matchAll(VOICE_ERROR)].map((match) => unescape(match[2]))
}

/** The source up to the parenthesis that closes a call whose arguments start at `start`. */
function callArguments(source: string, start: number): string {
    let depth = 1
    for (const token of source.slice(start).matchAll(/"(?:[^"\\]|\\[^])*"|[()]/g)) {
        if (token[0] === '(') depth++
        else if (token[0] === ')' && --depth === 0) return source.slice(start, start + token.index)
    }
    return ''
}

const rustTexts = (source: string) => [...source.matchAll(RUST_TEXT)].map((match) => unescape(match[1].replace(/\\\r?\n\s*/g, '')))

/**
 * Finds the texts the server sends to the interface in Rust source. Formatted ones keep their
 * slots as written (`{max_chars}`, `{}`), which is how the dictionaries list them.
 */
export function extractServerMessages(source: string): string[] {
    const code = source.replace(/#\[cfg\(test\)\]\s*(?:pub )?mod \w+ \{[^]*?\n\}/g, '')
    const messages: string[] = []
    for (const call of code.matchAll(SERVER_CALL)) {
        const texts = rustTexts(callArguments(code, call.index + call[0].length))
        // Calls to these name something first (a rate limit key) and take the text last.
        messages.push(...(call[1] ? texts.slice(-1) : texts))
    }
    for (const pattern of SERVER_TEXTS) {
        for (const match of code.matchAll(pattern)) messages.push(...(match[1] === undefined ? rustTexts(match[0]).filter((text) => text.includes(' ')) : [unescape(match[1])]))
    }
    return messages
}
