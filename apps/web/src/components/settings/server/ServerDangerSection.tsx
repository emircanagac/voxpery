import { useState } from 'react'
import { Trash2 } from 'lucide-react'
import { serverApi } from '../../../api'
import { t } from '../../../i18n'
import { tRich } from '../../../i18nRich'
import { useAppStore } from '../../../stores/app'
import { useAuthStore } from '../../../stores/auth'
import type { MemberInfo } from '../../../api/contracts'
import type { Server } from '../../../types'
import ConfirmDialog from '../../ConfirmDialog'
import { SettingsBox, SettingsButton, SettingsError, SettingsRow } from '../SettingsParts'
import TransferOwnership from './TransferOwnership'

export default function ServerDangerSection({ server, members, onDeleted }: { server: Server; members: MemberInfo[]; onDeleted: () => void }) {
  const [deleting, setDeleting] = useState(false)
  return (
    <SettingsBox>
      <TransferOwnership server={server} members={members} />
      <SettingsRow
        danger
        icon={<Trash2 size={18} />}
        title={t('Delete server')}
        description={t('Deleting this server will permanently remove all channels, invites, and messages. This action cannot be undone.')}
      >
        <SettingsButton tone="danger" onClick={() => setDeleting(true)}>{t('Delete server')}</SettingsButton>
      </SettingsRow>
      {deleting && <DeleteServer server={server} onClose={() => setDeleting(false)} onDeleted={onDeleted} />}
    </SettingsBox>
  )
}

function DeleteServer({ server, onClose, onDeleted }: { server: Server; onClose: () => void; onDeleted: () => void }) {
  const token = useAuthStore((state) => state.token)
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)

  const remove = async () => {
    setError(null)
    if (name.trim() !== server.name) {
      setError(t('Server name does not match.'))
      return
    }
    try {
      await serverApi.delete(server.id, token)
      const servers = await serverApi.list(token)
      const store = useAppStore.getState()
      store.setServers(servers)
      store.setActiveServer(servers.find((item) => item.invite_code === 'voxpery' || item.name === 'Voxpery')?.id ?? servers[0]?.id ?? null)
      onDeleted()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to delete server.'))
    }
  }

  return (
    <ConfirmDialog title={t('Delete server')} confirmLabel={t('Delete server')} onCancel={onClose} onConfirm={() => void remove()}>
      <p>{tRich('Type {{name}} to confirm permanent deletion.', { name: <strong>{server.name}</strong> })}</p>
      <SettingsError>{error}</SettingsError>
      <input
        className="settings-input"
        aria-label={t('Server name')}
        value={name}
        autoComplete="off"
        onChange={(event) => setName(event.target.value)}
      />
    </ConfirmDialog>
  )
}
