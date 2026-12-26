import { t } from '../i18n'
import AutoGrowTextarea from './AutoGrowTextarea'
import { tRich } from '../i18nRich'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import ModalSurface from './ModalSurface'
import { X, Shield, Settings, AlertTriangle } from 'lucide-react'
import type { Channel, ServerRole } from '../api'
import { channelApi, serverApi } from '../api'
import type { ChannelOverride } from '../api'
import { useAuthStore } from '../stores/auth'
import { channelPermissionOptions } from '../channelPermissionOptions'

const CHANNEL_NAME_MAX = 32
const CATEGORY_NAME_MAX = 32
const CHANNEL_DESCRIPTION_MAX = 120

function validateChannelNameInput(raw: string): string | null {
    const value = raw.trim()
    if (!value) return t('Channel name is required.')
    if (Array.from(value).length > CHANNEL_NAME_MAX) {
        return t('Channel name must be {{max}} characters or fewer.', { max: CHANNEL_NAME_MAX })
    }
    if (!/^[\p{L}\p{N}_ #-]+$/u.test(value)) {
        return t("Channel name can only include letters, numbers, spaces, '#', '-' and '_'.")
    }
    if (value.includes('  ')) {
        return t('Channel name cannot contain consecutive spaces.')
    }
    return null
}

function validateCategoryNameInput(raw: string): string | null {
    const value = raw.trim()
    if (!value) return t('Category name is required.')
    if (Array.from(value).length > CATEGORY_NAME_MAX) {
        return t('Category name must be {{max}} characters or fewer.', { max: CATEGORY_NAME_MAX })
    }
    if (!/^[\p{L}\p{N}_ #-]+$/u.test(value)) {
        return t("Category name can only include letters, numbers, spaces, '#', '-' and '_'.")
    }
    if (value.includes('  ')) {
        return t('Category name cannot contain consecutive spaces.')
    }
    return null
}

function validateChannelDescriptionInput(raw: string): string | null {
    const value = raw.trim()
    if (!value) return null
    if (Array.from(value).length > CHANNEL_DESCRIPTION_MAX) {
        return t('Channel description must be {{max}} characters or fewer.', { max: CHANNEL_DESCRIPTION_MAX })
    }
    return null
}

interface ChannelSettingsModalProps {
    channel: Channel
    serverRoles: ServerRole[]
    /** Permission overrides are owner-only; channel managers only see Overview and Danger Zone. */
    canManagePermissions: boolean
    /** Tab shown first; `permissions` needs `canManagePermissions`. */
    initialTab?: 'general' | 'permissions'
    onClose: () => void
    onUpdated?: (channel: Channel) => void
    onDeleted?: (channelId: string) => void
}

export default function ChannelSettingsModal({
    channel,
    serverRoles,
    canManagePermissions,
    initialTab = 'general',
    onClose,
    onUpdated,
    onDeleted,
}: ChannelSettingsModalProps) {
    const { token } = useAuthStore()
    const [tab, setTab] = useState<'general' | 'permissions' | 'danger'>('general')

    // General state
    const [name, setName] = useState(channel.name)
    const [category, setCategory] = useState(channel.category ?? '')
    const [description, setDescription] = useState(channel.description ?? '')
    const [savingGeneral, setSavingGeneral] = useState(false)
    const [error, setError] = useState<string | null>(null)

    // Permissions state
    const [overrides, setOverrides] = useState<ChannelOverride[]>([])
    const [categoryOverrides, setCategoryOverrides] = useState<ChannelOverride[]>([])
    const [permissionScope, setPermissionScope] = useState<'channel' | 'category'>('channel')
    const [selectedRoleId, setSelectedRoleId] = useState<string | null>(null)
    const [loadingPerms, setLoadingPerms] = useState(false)
    const [loadingCategoryPerms, setLoadingCategoryPerms] = useState(false)
    const [fallbackRoles, setFallbackRoles] = useState<ServerRole[]>([])
    const [loadingRoles, setLoadingRoles] = useState(false)
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false)
    const [deletingChannel, setDeletingChannel] = useState(false)
    const effectiveRoles = fallbackRoles.length > 0 ? fallbackRoles : serverRoles

    const openPermissionsTab = async () => {
        setTab('permissions')
        const hasEveryoneRole = effectiveRoles.some((r) => r.name.trim().toLowerCase() === 'everyone')
        if ((!hasEveryoneRole || effectiveRoles.length === 0) && !loadingRoles && channel.server_id) {
            setLoadingRoles(true)
            try {
                const roles = await serverApi.listRoles(channel.server_id, token, { includeSystem: true })
                setFallbackRoles(roles)
            } catch (e) {
                console.error(e)
            } finally {
                setLoadingRoles(false)
            }
        }
        if (overrides.length === 0 && !loadingPerms) {
            setLoadingPerms(true)
            try {
                const ov = await channelApi.getOverrides(channel.id, token)
                setOverrides(ov)
            } catch (e) {
                console.error(e)
            } finally {
                setLoadingPerms(false)
            }
        }
        if (channel.category?.trim() && channel.server_id && !loadingCategoryPerms && categoryOverrides.length === 0) {
            setLoadingCategoryPerms(true)
            try {
                const cov = await channelApi.getCategoryOverrides(channel.server_id, channel.category.trim(), token)
                setCategoryOverrides(cov)
            } catch (e) {
                console.error(e)
            } finally {
                setLoadingCategoryPerms(false)
            }
        }
    }

    const openedInitialTabRef = useRef(false)
    useEffect(() => {
        if (openedInitialTabRef.current || initialTab !== 'permissions' || !canManagePermissions) return
        openedInitialTabRef.current = true
        void openPermissionsTab()
    })

    const handleSaveGeneral = async () => {
        const channelValidation = validateChannelNameInput(name)
        if (channelValidation) {
            setError(channelValidation)
            return
        }
        if (category.trim()) {
            const categoryValidation = validateCategoryNameInput(category)
            if (categoryValidation) {
                setError(categoryValidation)
                return
            }
        }
        const descriptionValidation = validateChannelDescriptionInput(description)
        if (descriptionValidation) {
            setError(descriptionValidation)
            return
        }
        setSavingGeneral(true)
        setError(null)
        try {
            const updated = await channelApi.rename(
                channel.id,
                name,
                token,
                category.trim() || undefined,
                description.trim() || undefined,
            )
            onUpdated?.(updated)
            onClose()
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
            setSavingGeneral(false)
        }
    }

    useEffect(() => {
        setName(channel.name)
        setCategory(channel.category ?? '')
        setDescription(channel.description ?? '')
        setPermissionScope('channel')
        setOverrides([])
        setCategoryOverrides([])
        setSelectedRoleId(null)
    }, [channel.id, channel.name, channel.category, channel.description])

    const handleDelete = async () => {
        setDeletingChannel(true)
        setError(null)
        try {
            await channelApi.delete(channel.id, token)
            onDeleted?.(channel.id)
            onClose()
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e))
        } finally {
            setDeletingChannel(false)
            setShowDeleteConfirm(false)
        }
    }

    useEffect(() => {
        if (selectedRoleId && !effectiveRoles.some((role) => role.id === selectedRoleId)) {
            setSelectedRoleId(null)
        }
    }, [effectiveRoles, selectedRoleId])

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape') return
            e.preventDefault()
            if (showDeleteConfirm) {
                setShowDeleteConfirm(false)
                return
            }
            onClose()
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [onClose, showDeleteConfirm])

    const currentOverride = useMemo(() => {
        if (!selectedRoleId) return null
        const source = permissionScope === 'category' ? categoryOverrides : overrides
        return source.find(o => o.role_id === selectedRoleId) || { role_id: selectedRoleId, allow: 0, deny: 0 }
    }, [selectedRoleId, overrides, categoryOverrides, permissionScope])

    const updateOverrideBit = async (bit: number, type: 'allow' | 'deny' | 'inherit') => {
        if (!selectedRoleId || !currentOverride) return
        
        let newAllow = currentOverride.allow
        let newDeny = currentOverride.deny

        if (type === 'allow') {
            newAllow |= bit
            newDeny &= ~bit
        } else if (type === 'deny') {
            newDeny |= bit
            newAllow &= ~bit
        } else {
            newAllow &= ~bit
            newDeny &= ~bit
        }

        try {
            if (permissionScope === 'category' && channel.server_id && channel.category?.trim()) {
                const updated = await channelApi.updateCategoryOverride(
                    channel.server_id,
                    channel.category.trim(),
                    selectedRoleId,
                    newAllow,
                    newDeny,
                    token,
                )
                setCategoryOverrides(prev => {
                    const filtered = prev.filter(o => o.role_id !== selectedRoleId)
                    return [...filtered, updated]
                })
            } else {
                const updated = await channelApi.updateOverride(channel.id, selectedRoleId, newAllow, newDeny, token)
                setOverrides(prev => {
                    const filtered = prev.filter(o => o.role_id !== selectedRoleId)
                    return [...filtered, updated]
                })
            }
        } catch (e) {
            console.error(e)
        }
    }

    const permOptions = channelPermissionOptions(channel.channel_type, permissionScope)

    return (
        <div className="modal-overlay" onClick={onClose}>
            <ModalSurface name={t('Channel Settings')} className="modal modal-server-settings channel-settings-modal" onClick={e => e.stopPropagation()}>
                <div className="server-settings-layout">
                    <div className="server-settings-nav channel-settings-nav">
                        <div className="channel-settings-nav-title">
                            {channel.name}
                        </div>
                        <div className="channel-settings-nav-subtitle">
                            {t('Channel settings')}
                        </div>
                        <button
                            className={`server-settings-nav__item ${tab === 'general' ? 'server-settings-nav__item--active' : ''}`}
                            onClick={() => setTab('general')}
                        >
                            <Settings size={16} />
                            {t('Overview')}
                        </button>
                        {canManagePermissions && (
                            <button
                                className={`server-settings-nav__item ${tab === 'permissions' ? 'server-settings-nav__item--active' : ''}`}
                                onClick={() => { void openPermissionsTab() }}
                            >
                                <Shield size={16} />
                                {t('Permissions')}
                            </button>
                        )}
                        <button
                            className={`server-settings-nav__item ${tab === 'danger' ? 'server-settings-nav__item--active' : ''}`}
                            onClick={() => setTab('danger')}
                        >
                            <AlertTriangle size={16} />
                            {t('Danger Zone')}
                        </button>
                    </div>

                    <div className="server-settings-content">
                        <div className="server-settings-card channel-settings-card">
                            <div className="server-settings-header channel-settings-header">
                                <div className="server-settings-header__text">
                                    <h2>{tab === 'general' ? t('Overview') : tab === 'permissions' ? t('Permissions') : t('Danger Zone')}</h2>
                                    <p className="server-settings-header__hint">
                                        {tab === 'general'
                                            ? t('Name, category and description of this channel.')
                                            : tab === 'permissions'
                                                ? t('Allow or deny what each role can do in this channel.')
                                                : t('Delete this channel and everything in it.')}
                                    </p>
                                </div>
                                <button className="server-settings-close-btn" onClick={onClose} aria-label={t('Close')}>
                                    <X size={18} />
                                </button>
                            </div>

                            <div className="server-settings-body server-settings-body--with-tabs">
                                {error && <div className="modal-error server-settings-error" role="alert">{error && t(error)}</div>}

                                {tab === 'general' && (
                                    <div className="server-settings-section channel-settings-general">
                                        <div className="form-group">
                                            <label htmlFor="channel-settings-modal-channel-name">{t('Channel Name')}</label>
                                            <input id="channel-settings-modal-channel-name"
                                                type="text"
                                                value={name}
                                                onChange={e => setName(e.target.value)}
                                                placeholder="new-channel-name"
                                                maxLength={CHANNEL_NAME_MAX}
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="channel-settings-modal-category">{t('Category')}</label>
                                            <input id="channel-settings-modal-category"
                                                type="text"
                                                value={category}
                                                onChange={e => setCategory(e.target.value)}
                                                placeholder={t('e.g. Squad 1')}
                                                maxLength={CATEGORY_NAME_MAX}
                                            />
                                        </div>
                                        <div className="form-group">
                                            <label htmlFor="channel-settings-modal-description">{t('Description')}</label>
                                            <AutoGrowTextarea id="channel-settings-modal-description"
                                                value={description}
                                                onChange={e => setDescription(e.target.value)}
                                                placeholder={t('What is this channel for?')}
                                                rows={3}
                                                maxLength={CHANNEL_DESCRIPTION_MAX}
                                            />
                                        </div>
                                        <button
                                            className="btn btn-primary"
                                            onClick={handleSaveGeneral}
                                            disabled={
                                                name.trim().length === 0
                                                || (
                                                    name.trim() === channel.name
                                                    && category.trim() === (channel.category ?? '').trim()
                                                    && description.trim() === (channel.description ?? '').trim()
                                                )
                                                || savingGeneral
                                            }
                                        >
                                            {savingGeneral ? t('Saving...') : t('Save Changes')}
                                        </button>
                                    </div>
                                )}

                                {tab === 'permissions' && (
                                    <div className="server-settings-section channel-settings-permissions">
                                        <div className="channel-settings-roles-col">
                                            <label className="channel-settings-label">{t('Roles')}</label>
                                            <div className="channel-settings-roles-list">
                                                {effectiveRoles.map(role => (
                                                    <button
                                                        type="button"
                                                        key={role.id}
                                                        className={`server-role-list-item ${selectedRoleId === role.id ? 'server-role-list-item--active' : ''}`}
                                                        aria-current={selectedRoleId === role.id ? 'true' : undefined}
                                                        onClick={() => setSelectedRoleId(role.id)}
                                                    >
                                                        <span className="channel-settings-role-main">
                                                            <span className="channel-settings-role-dot" style={{ backgroundColor: role.color || 'var(--text-secondary)' }} />
                                                            {role.name}
                                                        </span>
                                                    </button>
                                                ))}
                                                {loadingRoles && (
                                                    <div className="channel-settings-roles-empty">{t('Loading roles...')}</div>
                                                )}
                                                {!loadingRoles && effectiveRoles.length === 0 && (
                                                    <div className="channel-settings-roles-empty">{t('No roles found in this server.')}</div>
                                                )}
                                            </div>
                                        </div>
                                        <div className="channel-settings-perm-col">
                                            {channel.category?.trim() && (
                                                <div className="channel-permission-scope">
                                                    <button
                                                        type="button"
                                                        className={`channel-permission-scope-btn ${permissionScope === 'channel' ? 'is-active' : ''}`}
                                                        aria-pressed={permissionScope === 'channel'}
                                                        onClick={() => setPermissionScope('channel')}
                                                    >
                                                        {t('This channel')}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        className={`channel-permission-scope-btn ${permissionScope === 'category' ? 'is-active' : ''}`}
                                                        aria-pressed={permissionScope === 'category'}
                                                        onClick={() => setPermissionScope('category')}
                                                    >
                                                        {t('Category ({{name}})', { name: channel.category })}
                                                    </button>
                                                </div>
                                            )}
                                            {!selectedRoleId ? (
                                                <div className="role-edit-empty channel-settings-empty">
                                                    {t('Select a role to configure channel permissions')}
                                                </div>
                                            ) : (permissionScope === 'category' ? loadingCategoryPerms : loadingPerms) ? (
                                                <div className="role-edit-empty channel-settings-empty">{t('Loading...')}</div>
                                            ) : (
                                                <>
                                                    <label className="channel-settings-label channel-settings-label--spaced">
                                                        {t('Advanced Permissions')}
                                                    </label>
                                                    {permOptions.map(opt => {
                                                        const isAllowed = (currentOverride!.allow & opt.bit) === opt.bit
                                                        const isDenied = (currentOverride!.deny & opt.bit) === opt.bit
                                                        return (
                                                            <div key={opt.bit} className="channel-perm-row">
                                                                <span>{opt.label}</span>
                                                                <div className="channel-perm-switches" role="group" aria-label={opt.label}>
                                                                    <button
                                                                        type="button"
                                                                        className={`channel-perm-btn ${isDenied ? 'is-denied' : ''}`}
                                                                        aria-label={t('{{label}}: Deny', { label: opt.label })}
                                                                        aria-pressed={isDenied}
                                                                        title={t('Deny')}
                                                                        onClick={() => updateOverrideBit(opt.bit, 'deny')}
                                                                    >
                                                                        <X size={14} />
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className={`channel-perm-btn ${!isAllowed && !isDenied ? 'is-inherit' : ''}`}
                                                                        aria-label={t('{{label}}: Inherit', { label: opt.label })}
                                                                        aria-pressed={!isAllowed && !isDenied}
                                                                        title={t('Inherit')}
                                                                        onClick={() => updateOverrideBit(opt.bit, 'inherit')}
                                                                    >
                                                                        /
                                                                    </button>
                                                                    <button
                                                                        type="button"
                                                                        className={`channel-perm-btn ${isAllowed ? 'is-allowed' : ''}`}
                                                                        aria-label={t('{{label}}: Allow', { label: opt.label })}
                                                                        aria-pressed={isAllowed}
                                                                        title={t('Allow')}
                                                                        onClick={() => updateOverrideBit(opt.bit, 'allow')}
                                                                    >
                                                                        ✓
                                                                    </button>
                                                                </div>
                                                            </div>
                                                        )
                                                    })}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {tab === 'danger' && (
                                    <div className="server-settings-section channel-settings-danger">
                                        <div className="server-settings-card server-settings-card--danger channel-settings-danger-card">
                                            <h3 className="server-settings-card__title server-settings-card__title--danger">{t('Delete Channel')}</h3>
                                            <p className="server-settings-danger-text">
                                                {t('Deleting this channel permanently removes its message history and cannot be undone.')}
                                            </p>
                                            <button
                                                type="button"
                                                className="btn btn-danger"
                                                onClick={() => setShowDeleteConfirm(true)}
                                            >
                                                {t('Delete Channel')}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            </ModalSurface>
            {showDeleteConfirm && createPortal(
                <div
                    className="modal-overlay"
                    onClick={(e) => {
                        e.stopPropagation()
                        if (!deletingChannel) setShowDeleteConfirm(false)
                    }}
                >
                    <ModalSurface name={t('Delete channel')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete channel')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Are you sure you want to delete {{name}}? This action cannot be undone.', { name: <strong>{channel.name}</strong> })}
                        </p>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setShowDeleteConfirm(false)}
                                disabled={deletingChannel}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handleDelete()}
                                disabled={deletingChannel}
                            >
                                {deletingChannel ? t('Deleting...') : t('Delete Channel')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>, document.body,
            )}
        </div>
    )
}
