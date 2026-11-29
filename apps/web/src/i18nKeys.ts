/**
 * Finds the English texts passed to `t()` and `tRich()` in source code. Only plain
 * string literals count, so every text the interface can show is known before it is shown and can
 * be translated.
 */
const T_CALL = /(?<![\w.$])(?:t|tRich)\(\s*(['"])((?:\\.|(?!\1)[^\\\r\n])*)\1/g

/**
 * Finds the messages the server sends with its errors (`AppError::Validation("...")` and the
 * fixed `#[error("...")]` texts) in Rust source. The interface shows them translated.
 */
const SERVER_ERROR = /AppError::(?:NotFound|Forbidden|Validation|Conflict|TooManyRequests|FeatureDisabled|ReauthenticationRequired)\(\s*"((?:[^"\\]|\\.)*)"|#\[error\("([^"{}]*)"\)\]/g

const unescape = (text: string) => text.replace(/\\(['"\\])/g, '$1')

export function extractTranslationKeys(source: string): string[] {
    return [...source.matchAll(T_CALL)].map((match) => unescape(match[2]))
}

export function extractServerErrorMessages(source: string): string[] {
    return [...source.matchAll(SERVER_ERROR)].map((match) => unescape(match[1] ?? match[2]))
}
