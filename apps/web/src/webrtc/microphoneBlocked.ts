import { t } from '../i18n'
/** Turning the microphone on is refused while a moderator keeps it off (server mute or deafen). */
export class MicrophoneBlockedError extends Error {
    constructor() {
        super(t('You are muted by the server. The microphone stays off until a moderator lifts the mute.'))
        this.name = 'MicrophoneBlockedError'
    }
}
