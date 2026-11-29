import { t } from './i18n'
export function formatVoiceChannelDuration(elapsedMs: number): string {
    const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
    const hours = Math.floor(totalSeconds / 3600)
    const minutes = Math.floor((totalSeconds % 3600) / 60)
    const seconds = totalSeconds % 60

    if (hours > 0) {
        return `${hours}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`
    }

    return `${minutes}:${seconds.toString().padStart(2, '0')}`
}

/** Spoken form of the same duration, for screen readers: "6 minutes 14 seconds". */
export function describeVoiceChannelDuration(elapsedMs: number): string {
    const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000))
    const parts: Array<[number, (value: number) => string]> = [
        [Math.floor(totalSeconds / 3600), (value) => (value === 1 ? t('{{count}} hour', { count: value }) : t('{{count}} hours', { count: value }))],
        [Math.floor((totalSeconds % 3600) / 60), (value) => (value === 1 ? t('{{count}} minute', { count: value }) : t('{{count}} minutes', { count: value }))],
        [totalSeconds % 60, (value) => (value === 1 ? t('{{count}} second', { count: value }) : t('{{count}} seconds', { count: value }))],
    ]
    const spoken = parts
        .filter(([value], index) => value > 0 || (index === 2 && totalSeconds < 60))
        .map(([value, unit]) => unit(value))
    return spoken.join(' ')
}
