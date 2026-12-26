import { t } from '../i18n'
import { tRich } from '../i18nRich'
import { type FormEvent, type RefObject, type Dispatch, type SetStateAction } from 'react'
import { serverApi, channelApi, type Channel } from '../api'
import CategorySettingsWindow from '../components/settings/channel/CategorySettingsWindow'
import ChannelSettingsWindow from '../components/settings/channel/ChannelSettingsWindow'
import ModalSurface from '../components/ModalSurface'
import { CATEGORY_NAME_MAX } from './appLayoutModel'
import { useComposerFocusAfterClose } from '../messageComposerFocus'

export interface ServerConfirmDialogsProps {
    activeServerId: string | null
    categoryPermissionsTarget: string | null
    channelDialogReturnFocusRef: RefObject<HTMLElement | null>
    channelSettingsTarget: Channel | null
    channels: Channel[]
    deleteCategoryConfirm: string | null
    deleteCategoryError: string | null
    deleteChannelConfirm: Channel | null
    deleteMessageConfirmId: string | null
    handleDeleteChannel: (channel: Channel) => Promise<void>
    handleDeleteMessage: (messageId: string) => Promise<void>
    handleRenameCategory: (e: FormEvent) => Promise<void>
    isActiveServerOwner: boolean
    isMobileViewport: boolean
    renameCategoryError: string | null
    renameCategoryName: string
    resolveDeleteCategoryMoveTarget: (categoryName: string) => string | null
    setCategoryPermissionsTarget: Dispatch<SetStateAction<string | null>>
    setChannelCategoriesForServer: (serverId: string, categories: string[]) => void
    setChannelSettingsTarget: Dispatch<SetStateAction<Channel | null>>
    setChannels: (channels: Channel[]) => void
    setChannelsForServer: (serverId: string, channels: Channel[]) => void
    setDeleteCategoryConfirm: Dispatch<SetStateAction<string | null>>
    setDeleteCategoryError: Dispatch<SetStateAction<string | null>>
    setDeleteChannelConfirm: Dispatch<SetStateAction<Channel | null>>
    setDeleteMessageConfirmId: Dispatch<SetStateAction<string | null>>
    setRenameCategoryError: Dispatch<SetStateAction<string | null>>
    setRenameCategoryFrom: Dispatch<SetStateAction<string | null>>
    setRenameCategoryName: Dispatch<SetStateAction<string>>
    setShowRenameCategory: Dispatch<SetStateAction<boolean>>
    showRenameCategory: boolean
    token: string | null
}

/** Moved unchanged out of AppLayout.tsx. */
export default function ServerConfirmDialogs({
    activeServerId,
    categoryPermissionsTarget,
    channelDialogReturnFocusRef,
    channelSettingsTarget,
    channels,
    deleteCategoryConfirm,
    deleteCategoryError,
    deleteChannelConfirm,
    deleteMessageConfirmId,
    handleDeleteChannel,
    handleDeleteMessage,
    handleRenameCategory,
    isActiveServerOwner,
    isMobileViewport,
    renameCategoryError,
    renameCategoryName,
    resolveDeleteCategoryMoveTarget,
    setCategoryPermissionsTarget,
    setChannelCategoriesForServer,
    setChannelSettingsTarget,
    setChannels,
    setChannelsForServer,
    setDeleteCategoryConfirm,
    setDeleteCategoryError,
    setDeleteChannelConfirm,
    setDeleteMessageConfirmId,
    setRenameCategoryError,
    setRenameCategoryFrom,
    setRenameCategoryName,
    setShowRenameCategory,
    showRenameCategory,
    token,
}: ServerConfirmDialogsProps) {
    useComposerFocusAfterClose(!!deleteMessageConfirmId)
    return (
        <>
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
            {channelSettingsTarget && (
                <ChannelSettingsWindow
                    channel={channels.find((channel) => channel.id === channelSettingsTarget.id) ?? channelSettingsTarget}
                    compact={isMobileViewport}
                    returnFocusRef={channelDialogReturnFocusRef}
                    canManagePermissions={isActiveServerOwner}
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
                <CategorySettingsWindow
                    compact={isMobileViewport}
                    returnFocusRef={channelDialogReturnFocusRef}
                    serverId={activeServerId}
                    category={categoryPermissionsTarget}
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
