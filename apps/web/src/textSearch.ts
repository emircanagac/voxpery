/**
 * Folds text for client-side search: case-insensitive, and accents and Turkish letters match
 * their base letter, so "sofrasi" and "SOFRASI" find "sofrası" (ı/i, İ/I, ş/s, ğ/g, ü/u, ö/o, ç/c).
 */
export function foldSearchText(value: string): string {
    return value
        .replace(/ı/g, 'i')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
}
