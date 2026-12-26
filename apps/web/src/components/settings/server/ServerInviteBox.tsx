import { useState } from 'react'
import { Check, Copy, Link2, RotateCcw } from 'lucide-react'
import { serverApi } from '../../../api'
import { t } from '../../../i18n'
import { resolveInviteBaseUrl } from '../../../inviteLinks'
import { useAppStore } from '../../../stores/app'
import { useAuthStore } from '../../../stores/auth'
import { useToastStore } from '../../../stores/toast'
import type { Server } from '../../../types'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton } from '../SettingsParts'

const withoutScheme = (url: string) => url.replace(/^https?:\/\//, '')

export default function ServerInviteBox({ server, canReset }: { server: Server; canReset: boolean }) {
  const token = useAuthStore((state) => state.token)
  const pushToast = useToastStore((state) => state.pushToast)
  const [copied, setCopied] = useState<'link' | 'code' | null>(null)
  const [resetting, setResetting] = useState(false)
  const link = `${resolveInviteBaseUrl()}/invite/${server.invite_code}`

  const copy = async (kind: 'link' | 'code') => {
    try {
      await navigator.clipboard.writeText(kind === 'link' ? link : server.invite_code)
      setCopied(kind)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      pushToast({
        level: 'error',
        title: t('Copy failed'),
        message: kind === 'link' ? t('Could not copy the invite link to your clipboard.') : t('Could not copy the invite code to your clipboard.'),
      })
    }
  }
  const reset = async () => {
    setResetting(false)
    try {
      const updated = await serverApi.rotateInvite(server.id, token)
      const store = useAppStore.getState()
      store.setServers(store.servers.map((item) => item.id === updated.id ? { ...item, invite_code: updated.invite_code } : item))
      pushToast({ level: 'info', title: t('Invite link reset'), message: t('The old invite link no longer works. Share the new one.') })
    } catch (error) {
      pushToast({ level: 'error', title: t('Could not reset the invite link'), message: error instanceof Error ? error.message : t('Please try again.') })
    }
  }

  return (
    <SettingsBox title={t('Invite people')} className="server-invites">
      <div className="server-invite-link">
        <Link2 size={16} aria-hidden="true" />
        <code>{withoutScheme(link)}</code>
        <SettingsButton tone="primary" onClick={() => void copy('link')}>
          {copied === 'link' ? <Check size={15} aria-hidden="true" /> : <Copy size={15} aria-hidden="true" />}
          {copied === 'link' ? t('Copied') : t('Copy link')}
        </SettingsButton>
      </div>
      <div className="server-invites__foot">
        <p>{t('Anyone with this link can join.')}</p>
        <SettingsButton tone="outline" onClick={() => void copy('code')}>{copied === 'code' ? t('Copied') : t('Copy short code')}</SettingsButton>
        {canReset && (
          <SettingsButton tone="outline" onClick={() => setResetting(true)}>
            <RotateCcw size={14} aria-hidden="true" />
            {t('Reset link')}
          </SettingsButton>
        )}
      </div>
      {resetting && (
        <ConfirmDialog title={t('Reset invite link')} confirmLabel={t('Reset link')} onCancel={() => setResetting(false)} onConfirm={() => void reset()}>
          {t('The current link and code stop working right away. People who already joined stay.')}
        </ConfirmDialog>
      )}
    </SettingsBox>
  )
}
