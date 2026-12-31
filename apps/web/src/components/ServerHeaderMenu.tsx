import { t } from '../i18n'
import CloseOnBack from './CloseOnBack'
import { ChevronDown, Copy, Settings2, Timer, UserPlus, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { buttonAnchor } from '../menuAnchor'
import type { Server } from '../types'
import InviteFriends from './InviteFriends'
import Menu, { MenuItem, type MenuAnchor } from './Menu'

type View = 'closed' | 'menu' | 'invite'

/** Server name button in the channel sidebar header, with Invite People and Server Settings. */
export default function ServerHeaderMenu({
    server,
    inviteLink,
    onOpenServerSettings,
    onOpenLimitedInvites,
}: {
    server: Pick<Server, 'id' | 'name' | 'invite_code'>
    inviteLink?: string
    onOpenServerSettings?: () => void
    /** Only for people who may manage the server's links. */
    onOpenLimitedInvites?: () => void
}) {
    const serverName = server.name
    const [view, setView] = useState<View>('closed')
    const [anchor, setAnchor] = useState<MenuAnchor | null>(null)
    const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle')
    const containerRef = useRef<HTMLDivElement>(null)
    const triggerRef = useRef<HTMLButtonElement>(null)
    const copyButtonRef = useRef<HTMLButtonElement>(null)
    const hasActions = !!inviteLink || !!onOpenServerSettings

    useEffect(() => {
        if (view !== 'invite') return
        const closeOnOutsidePress = (event: PointerEvent) => {
            if (!containerRef.current?.contains(event.target as Node)) setView('closed')
        }
        document.addEventListener('pointerdown', closeOnOutsidePress)
        return () => document.removeEventListener('pointerdown', closeOnOutsidePress)
    }, [view])

    useEffect(() => {
        if (view === 'invite') copyButtonRef.current?.focus()
        if (view !== 'invite') setCopyState('idle')
    }, [view])

    useEffect(() => {
        if (copyState !== 'copied') return
        const timer = window.setTimeout(() => setCopyState('idle'), 1400)
        return () => window.clearTimeout(timer)
    }, [copyState])

    const close = () => {
        setView('closed')
        triggerRef.current?.focus()
    }

    const copyInvite = () => {
        if (!inviteLink || typeof navigator === 'undefined' || !navigator.clipboard) {
            setCopyState('failed')
            return
        }
        navigator.clipboard.writeText(inviteLink).then(
            () => setCopyState('copied'),
            () => setCopyState('failed'),
        )
    }

    return (
        <div
            className="server-header-menu-root"
            ref={containerRef}
            onKeyDown={(event) => {
                if (event.key === 'Escape' && view === 'invite') {
                    event.stopPropagation()
                    close()
                }
            }}
        >
            <button
                ref={triggerRef}
                type="button"
                className="channel-header-server"
                onClick={(event) => {
                    setAnchor(buttonAnchor(event, { matchWidth: true }))
                    setView((current) => (current === 'closed' ? 'menu' : 'closed'))
                }}
                title={hasActions ? t('Server menu') : undefined}
                aria-haspopup="menu"
                aria-expanded={view !== 'closed'}
                disabled={!hasActions}
            >
                <span className="channel-header-title">{serverName}</span>
                {hasActions && (
                    <span className="channel-header-action" aria-hidden="true">
                        {view === 'closed' ? <ChevronDown size={14} /> : <X size={14} />}
                    </span>
                )}
            </button>

            {view === 'menu' && anchor && (
                <Menu anchor={anchor} label={t('{{serverName}} menu', { serverName })} onClose={() => setView('closed')}>
                    {inviteLink && (
                        <MenuItem icon={<UserPlus size={16} />} onSelect={() => setView('invite')}>{t('Invite people')}</MenuItem>
                    )}
                    {onOpenServerSettings && (
                        <MenuItem icon={<Settings2 size={16} />} onSelect={onOpenServerSettings}>{t('Server settings')}</MenuItem>
                    )}
                </Menu>
            )}

            {view === 'invite' && inviteLink && (
                <div className="server-invite-panel" role="dialog" aria-label={t('Invite people')}>
                    <CloseOnBack onClose={close} />
                    <div className="server-invite-panel-head">
                        <span>{t('Invite people to {{name}}', { name: serverName })}</span>
                        <button type="button" className="server-invite-panel-close" onClick={close} aria-label={t('Close invite panel')}>
                            <X size={14} />
                        </button>
                    </div>
                    <div className="server-invite-panel-row">
                        <input
                            className="server-invite-panel-link"
                            value={inviteLink}
                            readOnly
                            aria-label={t('Invite link')}
                            onFocus={(event) => event.currentTarget.select()}
                        />
                        <button ref={copyButtonRef} type="button" className="btn btn-primary server-invite-panel-copy" onClick={copyInvite}>
                            <Copy size={14} aria-hidden="true" />
                            {copyState === 'copied' ? t('Copied') : t('Copy')}
                        </button>
                    </div>
                    <p className="server-invite-panel-status" role="status">
                        {copyState === 'copied' && t('Invite link copied to your clipboard.')}
                        {copyState === 'failed' && t('Could not copy automatically. Select the link and copy it.')}
                    </p>
                    {onOpenLimitedInvites && (
                        <button type="button" className="server-invite-panel-limited" onClick={() => { setView('closed'); onOpenLimitedInvites() }}>
                            <Timer size={14} aria-hidden="true" />
                            {t('Make a link with a time or person limit')}
                        </button>
                    )}
                    <InviteFriends server={server} />
                </div>
            )}
        </div>
    )
}
