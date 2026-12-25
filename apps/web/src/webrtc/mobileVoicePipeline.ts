/**
 * Phones and tablets send the microphone as the browser cleaned it: their own echo cancellation and
 * noise suppression run in hardware, and RNNoise would compete with playback for a slow processor.
 */
export function shouldUseLightweightMobileVoicePipeline(
    navigatorTarget: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> | undefined = typeof navigator === 'undefined' ? undefined : navigator,
): boolean {
    if (!navigatorTarget) return false
    const userAgent = navigatorTarget.userAgent.toLowerCase()
    return /android|iphone|ipad|ipod|mobile/.test(userAgent)
        || (userAgent.includes('macintosh') && navigatorTarget.maxTouchPoints > 1)
}
