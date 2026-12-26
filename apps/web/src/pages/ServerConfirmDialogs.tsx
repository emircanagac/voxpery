import { t } from '../i18n'
import AutoGrowTextarea from '../components/AutoGrowTextarea'
import { tRich } from '../i18nRich'
import type { Server } from '../types'
import { type FormEvent, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { serverApi, channelApi, type Channel, type ServerRole } from '../api'
import ChannelSettingsModal from '../components/ChannelSettingsModal'
import ModalSurface from '../components/ModalSurface'
import CategoryPermissionsModal from '../components/CategoryPermissionsModal'
import { CATEGORY_NAME_MAX, REPORT_REASONS } from './appLayoutModel'
import { useComposerFocusAfterClose } from '../messageComposerFocus'
import { messagePreviewText } from '../replyPreview'

export interface ServerConfirmDialogsProps {
    activeServerId: string | null
    actuallyCloseServerSettings: () => void
    categoryPermissionsTarget: string | null
    channelDialogReturnFocusRef: RefObject<HTMLElement | null>
    channelSettingsTarget: Channel | null
    channels: Channel[]
    closeReportDialog: () => void
    deleteCategoryConfirm: string | null
    deleteCategoryError: string | null
    deleteChannelConfirm: Channel | null
    deleteMessageConfirmId: string | null
    deleteRoleConfirmId: string | null
    deleteServerError: string | null
    deleteServerInput: string
    handleDeleteChannel: (channel: Channel) => Promise<void>
    handleDeleteMessage: (messageId: string) => Promise<void>
    handleDeleteServer: () => Promise<void>
    handleRenameCategory: (e: FormEvent) => Promise<void>
    handleSubmitReport: () => Promise<void>
    isActiveServerOwner: boolean
    isLoggedIn: boolean
    renameCategoryError: string | null
    renameCategoryName: string
    reportDetails: string
    reportReason: "spam" | "harassment" | "inappropriate_content" | "impersonation" | "other"
    reportSubmitting: boolean
    reportTarget: { kind: "user" | "message"; userId: string; username: string; messageId?: string; messageContent?: string; } | null
    resolveDeleteCategoryMoveTarget: (categoryName: string) => string | null
    serverRoles: ServerRole[]
    serverSettingsReturnFocusRef: RefObject<HTMLElement | null>
    setCategoryPermissionsTarget: Dispatch<SetStateAction<string | null>>
    setChannelCategoriesForServer: (serverId: string, categories: string[]) => void
    setChannelSettingsTarget: Dispatch<SetStateAction<Channel | null>>
    setChannels: (channels: Channel[]) => void
    setChannelsForServer: (serverId: string, channels: Channel[]) => void
    setDeleteCategoryConfirm: Dispatch<SetStateAction<string | null>>
    setDeleteCategoryError: Dispatch<SetStateAction<string | null>>
    setDeleteChannelConfirm: Dispatch<SetStateAction<Channel | null>>
    setDeleteMessageConfirmId: Dispatch<SetStateAction<string | null>>
    setDeleteRoleConfirmId: Dispatch<SetStateAction<string | null>>
    setDeleteServerError: Dispatch<SetStateAction<string | null>>
    setDeleteServerInput: Dispatch<SetStateAction<string>>
    setRenameCategoryError: Dispatch<SetStateAction<string | null>>
    setRenameCategoryFrom: Dispatch<SetStateAction<string | null>>
    setRenameCategoryName: Dispatch<SetStateAction<string>>
    setReportDetails: Dispatch<SetStateAction<string>>
    setReportReason: Dispatch<SetStateAction<"spam" | "harassment" | "inappropriate_content" | "impersonation" | "other">>
    setRoleEditName: Dispatch<SetStateAction<string>>
    setRoleEditPermissions: Dispatch<SetStateAction<number>>
    setRoleEditPreAdminPermissions: Dispatch<SetStateAction<number | null>>
    setRolesError: Dispatch<SetStateAction<string | null>>
    setSelectedRoleId: Dispatch<SetStateAction<string | null>>
    setServerRoles: Dispatch<SetStateAction<ServerRole[]>>
    setShowDeleteServerConfirm: Dispatch<SetStateAction<boolean>>
    setShowRenameCategory: Dispatch<SetStateAction<boolean>>
    setShowUnsavedServerSettingsConfirm: Dispatch<SetStateAction<boolean>>
    settingsServer: Server | undefined
    showDeleteServerConfirm: boolean
    showRenameCategory: boolean
    showUnsavedServerSettingsConfirm: boolean
    token: string | null
}

/** Moved unchanged out of AppLayout.tsx. */
export default function ServerConfirmDialogs({
    activeServerId,
    actuallyCloseServerSettings,
    categoryPermissionsTarget,
    channelDialogReturnFocusRef,
    channelSettingsTarget,
    channels,
    closeReportDialog,
    deleteCategoryConfirm,
    deleteCategoryError,
    deleteChannelConfirm,
    deleteMessageConfirmId,
    deleteRoleConfirmId,
    deleteServerError,
    deleteServerInput,
    handleDeleteChannel,
    handleDeleteMessage,
    handleDeleteServer,
    handleRenameCategory,
    handleSubmitReport,
    isActiveServerOwner,
    isLoggedIn,
    renameCategoryError,
    renameCategoryName,
    reportDetails,
    reportReason,
    reportSubmitting,
    reportTarget,
    resolveDeleteCategoryMoveTarget,
    serverRoles,
    serverSettingsReturnFocusRef,
    setCategoryPermissionsTarget,
    setChannelCategoriesForServer,
    setChannelSettingsTarget,
    setChannels,
    setChannelsForServer,
    setDeleteCategoryConfirm,
    setDeleteCategoryError,
    setDeleteChannelConfirm,
    setDeleteMessageConfirmId,
    setDeleteRoleConfirmId,
    setDeleteServerError,
    setDeleteServerInput,
    setRenameCategoryError,
    setRenameCategoryFrom,
    setRenameCategoryName,
    setReportDetails,
    setReportReason,
    setRoleEditName,
    setRoleEditPermissions,
    setRoleEditPreAdminPermissions,
    setRolesError,
    setSelectedRoleId,
    setServerRoles,
    setShowDeleteServerConfirm,
    setShowRenameCategory,
    setShowUnsavedServerSettingsConfirm,
    settingsServer,
    showDeleteServerConfirm,
    showRenameCategory,
    showUnsavedServerSettingsConfirm,
    token,
}: ServerConfirmDialogsProps) {
    useComposerFocusAfterClose(!!deleteMessageConfirmId)
    return (
        <>
            {showUnsavedServerSettingsConfirm && (
                <div className="modal-overlay" onClick={() => setShowUnsavedServerSettingsConfirm(false)}>
                    <ModalSurface returnFocusRef={serverSettingsReturnFocusRef} name={t('Discard changes?')} className="modal confirm-modal server-delete-confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Discard changes?')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {t('You have unsaved changes to the server name or icon. If you close now, those changes will be lost.')}
                        </p>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setShowUnsavedServerSettingsConfirm(false)}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => {
                                    setShowUnsavedServerSettingsConfirm(false)
                                    actuallyCloseServerSettings()
                                }}
                            >
                                {t('Discard changes')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {deleteRoleConfirmId && settingsServer && (
                <div className="modal-overlay" onClick={() => setDeleteRoleConfirmId(null)}>
                    <ModalSurface name={t('Delete role')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete role')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {t('Are you sure you want to delete this role? This cannot be undone.')}
                        </p>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => setDeleteRoleConfirmId(null)}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={async () => {
                                    if (!isLoggedIn || !deleteRoleConfirmId) return
                                    setRolesError(null)
                                    try {
                                        await serverApi.deleteRole(settingsServer.id, deleteRoleConfirmId, token)
                                        const roles = await serverApi.listRoles(settingsServer.id, token)
                                        setServerRoles(roles)
                                        const next = roles[0]
                                        setSelectedRoleId(next?.id ?? null)
                                        setRoleEditName(next?.name ?? '')
                                        setRoleEditPermissions(next?.permissions ?? 0)
                                        setRoleEditPreAdminPermissions(null)
                                        setDeleteRoleConfirmId(null)
                                    } catch (err) {
                                        const message =
                                            err instanceof Error
                                                ? err.message
                                                : t('Failed to delete role.')
                                        setRolesError(message)
                                        setDeleteRoleConfirmId(null)
                                    }
                                }}
                            >
                                {t('Delete')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {reportTarget && (
                <div className="modal-overlay" onClick={closeReportDialog}>
                    <ModalSurface name={reportTarget.kind === 'message' ? 'Report message' : 'Report user'} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{reportTarget.kind === 'message' ? t('Report message') : t('Report user')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {reportTarget.kind === 'message'
                                ? tRich('Report {{name}}’s message to the server moderators.', { name: <strong>{reportTarget.username}</strong> })
                                : tRich('Report {{name}} to the server moderators.', { name: <strong>{reportTarget.username}</strong> })}
                        </p>
                        {reportTarget.kind === 'message' && reportTarget.messageContent && (
                            <div className="server-report-excerpt" style={{ marginBottom: 16 }}>
                                “{messagePreviewText(reportTarget.messageContent, 220)}”
                            </div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-confirm-dialogs-reason">{t('Reason')}</label>
                            <select id="server-confirm-dialogs-reason"
                                value={reportReason}
                                onChange={(e) => setReportReason(e.target.value as (typeof REPORT_REASONS)[number]['value'])}
                                disabled={reportSubmitting}
                            >
                                {REPORT_REASONS.map((reason) => (
                                    <option key={reason.value} value={reason.value}>
                                        {reason.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="form-group">
                            <label htmlFor="server-confirm-dialogs-extra-details">{t('Extra details (optional)')}</label>
                            <AutoGrowTextarea id="server-confirm-dialogs-extra-details"
                                value={reportDetails}
                                onChange={(e) => setReportDetails(e.target.value)}
                                rows={4}
                                maxLength={500}
                                placeholder={t('Add a short note to help moderators understand the issue.')}
                                disabled={reportSubmitting}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={closeReportDialog} disabled={reportSubmitting}>
                                {t('Cancel')}
                            </button>
                            <button type="button" className="btn btn-primary" onClick={() => void handleSubmitReport()} disabled={reportSubmitting}>
                                {reportSubmitting ? t('Submitting...') : t('Submit report')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {deleteMessageConfirmId && (
                <div className="modal-overlay" onClick={() => setDeleteMessageConfirmId(null)}>
                    <ModalSurface name={t('Delete message')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete message')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {t('Are you sure you want to delete this message?')}
                        </p>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setDeleteMessageConfirmId(null)}>
                                {t('Cancel')}
                            </button>
                            <button type="button" className="btn btn-danger" onClick={() => void handleDeleteMessage(deleteMessageConfirmId)}>
                                {t('Delete')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {deleteChannelConfirm && (
                <div className="modal-overlay" onClick={() => setDeleteChannelConfirm(null)}>
                    <ModalSurface name={t('Delete channel')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete channel')}</h2>
                        <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                            {tRich('Are you sure you want to permanently delete {{name}}?', { name: <strong>#{deleteChannelConfirm.name}</strong> })}
                        </p>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setDeleteChannelConfirm(null)}>
                                {t('Cancel')}
                            </button>
                            <button type="button" className="btn btn-danger" onClick={() => void handleDeleteChannel(deleteChannelConfirm)}>
                                {t('Delete')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {showDeleteServerConfirm && settingsServer && (
                <div className="modal-overlay" onClick={() => { setShowDeleteServerConfirm(false); setDeleteServerError(null) }}>
                    <ModalSurface name={t('Delete Server')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete Server')}</h2>
                        <p style={{ marginBottom: 10, color: 'var(--text-secondary)' }}>
                            {tRich('Type {{name}} to confirm permanent deletion.', { name: <strong>{settingsServer.name}</strong> })}
                        </p>
                        {deleteServerError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 12 }}>{deleteServerError && t(deleteServerError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-confirm-dialogs-server-name">{t('Server Name')}</label>
                            <input id="server-confirm-dialogs-server-name"
                                type="text"
                                value={deleteServerInput}
                                onChange={(e) => setDeleteServerInput(e.target.value)}
                                placeholder={settingsServer.name}
                            />
                        </div>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                onClick={() => { setShowDeleteServerConfirm(false); setDeleteServerError(null) }}
                            >
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                onClick={() => void handleDeleteServer()}
                            >
                                {t('Delete Server')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {channelSettingsTarget && (
                <ChannelSettingsModal
                    channel={channelSettingsTarget}
                    serverRoles={serverRoles}
                    canManagePermissions={isActiveServerOwner}
                    initialTab="permissions"
                    onClose={() => setChannelSettingsTarget(null)}
                    onUpdated={async (updated: Channel) => {
                        setChannels(channels.map(c => c.id === updated.id ? updated : c))
                        if (activeServerId) {
                            const categories = await channelApi.listCategories(activeServerId, token).catch(() => [])
                            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
                        }
                    }}
                    onDeleted={async (id: string) => {
                        setChannels(channels.filter(c => c.id !== id))
                        if (activeServerId) {
                            const categories = await channelApi.listCategories(activeServerId, token).catch(() => [])
                            setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
                        }
                    }}
                />
            )}

            {/* Rename Category Modal */}
            {showRenameCategory && (
                <div className="modal-overlay" onClick={() => { setShowRenameCategory(false); setRenameCategoryError(null); setRenameCategoryFrom(null) }}>
                    <ModalSurface returnFocusRef={channelDialogReturnFocusRef} as="form" name={t('Rename Category')} className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleRenameCategory}>
                        <h2>{t('Rename Category')}</h2>
                        {renameCategoryError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{renameCategoryError && t(renameCategoryError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-confirm-dialogs-category-name">{t('Category Name')}</label>
                            <input id="server-confirm-dialogs-category-name"
                                type="text"
                                value={renameCategoryName}
                                onChange={(e) => setRenameCategoryName(e.target.value)}
                                placeholder="new-category-name"
                                required
                                maxLength={CATEGORY_NAME_MAX}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowRenameCategory(false); setRenameCategoryError(null); setRenameCategoryFrom(null) }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary">{t('Save')}</button>
                        </div>
                    </ModalSurface>
                </div>
            )}
            {categoryPermissionsTarget && activeServerId && (
                <CategoryPermissionsModal
                    serverId={activeServerId}
                    category={categoryPermissionsTarget}
                    serverRoles={serverRoles}
                    onClose={() => setCategoryPermissionsTarget(null)}
                />
            )}
            {deleteCategoryConfirm && activeServerId && (
                <div className="modal-overlay" onClick={() => setDeleteCategoryConfirm(null)}>
                    <ModalSurface name={t('Delete category')} className="modal confirm-modal" onClick={(e) => e.stopPropagation()}>
                        <h2>{t('Delete category')}</h2>
                        {(() => {
                            const moveTarget = resolveDeleteCategoryMoveTarget(deleteCategoryConfirm)
                            const channelsInCategory = channels.filter(
                                (c) => (c.category ?? 'Channels') === deleteCategoryConfirm,
                            ).length
                            if (channelsInCategory > 0 && !moveTarget) {
                                return (
                                    <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                        <strong>{deleteCategoryConfirm}</strong>{' '}{t('is the only category. Create another category or delete its channels before deleting it.')}
                                    </p>
                                )
                            }
                            return channelsInCategory > 0 ? (
                                <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                    {tRich('Channels in {{category}} will be moved to {{target}}.', { category: <strong>{deleteCategoryConfirm}</strong>, target: <strong>{moveTarget}</strong> })}
                                </p>
                            ) : (
                                <p style={{ marginBottom: 16, color: 'var(--text-secondary)' }}>
                                    <strong>{deleteCategoryConfirm}</strong>{' '}{t('is empty.')}
                                </p>
                            )
                        })()}
                        {deleteCategoryError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 10 }}>{deleteCategoryError && t(deleteCategoryError)}</div>
                        )}
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => setDeleteCategoryConfirm(null)}>
                                {t('Cancel')}
                            </button>
                            <button
                                type="button"
                                className="btn btn-danger"
                                disabled={
                                    !resolveDeleteCategoryMoveTarget(deleteCategoryConfirm)
                                    && channels.some((c) => (c.category ?? 'Channels') === deleteCategoryConfirm)
                                }
                                onClick={async () => {
                                    try {
                                        const moveTarget = resolveDeleteCategoryMoveTarget(deleteCategoryConfirm)
                                        await channelApi.deleteCategory(
                                            activeServerId,
                                            deleteCategoryConfirm,
                                            token,
                                            moveTarget ?? undefined,
                                        )
                                        const [chs, categories] = await Promise.all([
                                            serverApi.channels(activeServerId, token),
                                            channelApi.listCategories(activeServerId, token).catch(() => []),
                                        ])
                                        setChannels(chs)
                                        setChannelsForServer(activeServerId, chs)
                                        setChannelCategoriesForServer(activeServerId, categories.map((c) => c.name))
                                        setDeleteCategoryConfirm(null)
                                        setDeleteCategoryError(null)
                                    } catch (err: unknown) {
                                        setDeleteCategoryError(err instanceof Error ? err.message : t('Failed to delete category.'))
                                    }
                                }}
                            >
                                {t('Delete Category')}
                            </button>
                        </div>
                    </ModalSurface>
                </div>
            )}
        </>
    )
}
