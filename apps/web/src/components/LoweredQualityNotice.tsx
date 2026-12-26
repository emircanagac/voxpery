import { SignalLow } from 'lucide-react'
import { t } from '../i18n'
import type { LoweredVideoCause } from '../webrtc/remoteVideoRecovery'

/** Says why a watched share or camera got blurry or stopped: someone's connection is weak for now. */
export default function LoweredQualityNotice({ cause, owner }: { cause: LoweredVideoCause | undefined; owner: string }) {
  return (
    <div className="voice-stage-quality-notice" role="status" hidden={!cause}>
      {cause && (
        <>
          <SignalLow size={14} aria-hidden />
          <span>
            {cause === 'own'
              ? t('Your connection is weak, quality is lower for now')
              : t("{{owner}}'s connection is weak, quality is lower for now", { owner })}
          </span>
        </>
      )}
    </div>
  )
}
