import { t } from '../i18n'
type PermissionBits = {
    manageServer: number
    manageRoles: number
    manageChannels: number
    viewAuditLog: number
    manageMessages: number
    managePins: number
    muteMembers: number
    deafenMembers: number
    moveMembers: number
    kickMembers: number
    banMembers: number
}

type ServerRoleEditorProps = {
    selectedRoleId: string | null
    roleEditName: string
    roleEditColor: string | null
    roleEditPermissions: number
    bits: PermissionBits
    onRoleNameChange: (value: string) => void
    onRoleColorChange: (value: string | null) => void
    onTogglePermission: (bit: number, isFullAdmin: boolean, checked: boolean) => void
}

export default function ServerRoleEditor({
    selectedRoleId,
    roleEditName,
    roleEditColor,
    roleEditPermissions,
    bits,
    onRoleNameChange,
    onRoleColorChange,
    onTogglePermission,
}: ServerRoleEditorProps) {
    if (!selectedRoleId) {
        return (
            <div className="server-role-editor-empty">
                <span className="server-role-editor-empty__eyebrow">{t('Role editor')}</span>
                <strong className="server-role-editor-empty__title">{t('Choose or create a role')}</strong>
                <p className="server-role-editor-empty__hint">
                    {t('Select a role from the list to edit its permissions, or create a new role to start building access rules.')}
                </p>
            </div>
        )
    }

    const groups = [
        {
            title: t('Server'),
            perms: [
                { label: t('Full admin'), bit: bits.manageServer },
                { label: t('Manage roles'), bit: bits.manageRoles },
                { label: t('Manage channels'), bit: bits.manageChannels },
                { label: t('View audit log'), bit: bits.viewAuditLog },
            ],
        },
        {
            title: t('Messages'),
            perms: [
                { label: t('Manage messages'), bit: bits.manageMessages },
                { label: t('Manage pins'), bit: bits.managePins },
            ],
        },
        {
            title: t('Voice'),
            perms: [
                { label: t('Mute members'), bit: bits.muteMembers },
                { label: t('Deafen members'), bit: bits.deafenMembers },
                { label: t('Move members'), bit: bits.moveMembers },
            ],
        },
        {
            title: t('Moderation'),
            perms: [
                { label: t('Kick members'), bit: bits.kickMembers },
                { label: t('Ban members'), bit: bits.banMembers },
            ],
        },
    ] as const

    return (
        <div className="server-role-editor">
            <div className="server-role-editor-meta">
                <div>
                    <label className="server-settings-card__title server-role-editor-label" htmlFor="server-role-editor-name">
                        {t('Role name')}
                    </label>
                    <input
                        id="server-role-editor-name"
                        type="text"
                        value={roleEditName}
                        onChange={(e) => onRoleNameChange(e.target.value)}
                        maxLength={64}
                        placeholder={t('Role name')}
                        className="server-role-editor-name-input"
                    />
                </div>
                <div className="server-role-editor-color-wrap">
                    <label className="server-settings-card__title server-role-editor-label">
                        {t('Role color')}
                    </label>
                    <div className="server-role-editor-color-row">
                        <input
                            type="color"
                            aria-label={t('Role color')}
                            value={roleEditColor ?? '#ffffff'}
                            onChange={(e) => onRoleColorChange(e.target.value)}
                            className="server-role-editor-color-input"
                        />
                        <button
                            type="button"
                            className="btn btn-secondary btn-xs server-role-color-clear"
                            onClick={() => onRoleColorChange(null)}
                        >
                            {t('Clear color')}
                        </button>
                    </div>
                </div>
            </div>
            <div className="server-role-permissions-wrap">
                <div className="server-settings-card__title server-role-editor-label">
                    {t('Permissions')}
                </div>
                <div className="server-role-permissions-groups">
                    {groups.map((group) => (
                        <section key={group.title} className="server-role-permission-group">
                            <div className="server-role-permission-group-title">{group.title}</div>
                            <div className="server-role-permission-group-items">
                                {group.perms.map((perm) => {
                                    const isFullAdmin = perm.bit === bits.manageServer
                                    const fullAdminOn = (roleEditPermissions & bits.manageServer) === bits.manageServer
                                    const isDisabled = !isFullAdmin && fullAdminOn
                                    return (
                                        <label
                                            key={perm.bit}
                                            className={`server-role-permission-item ${isDisabled ? 'server-role-permission-item--muted' : ''}`}
                                        >
                                            <input
                                                type="checkbox"
                                                checked={
                                                    fullAdminOn && !isFullAdmin
                                                        ? true
                                                        : (roleEditPermissions & perm.bit) === perm.bit
                                                }
                                                disabled={isDisabled}
                                                onChange={(e) => onTogglePermission(perm.bit, isFullAdmin, e.target.checked)}
                                            />
                                            <span>{perm.label}</span>
                                        </label>
                                    )
                                })}
                            </div>
                        </section>
                    ))}
                </div>
            </div>
        </div>
    )
}
