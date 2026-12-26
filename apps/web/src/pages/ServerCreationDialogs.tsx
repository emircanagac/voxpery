import { hasVisibleText } from '../messageLength'
import AutoGrowTextarea from '../components/AutoGrowTextarea'
import { t } from '../i18n'
import { type FormEvent, type RefObject, type Dispatch, type SetStateAction } from 'react'
import InviteRules from '../components/InviteRules'
import ModalSurface from '../components/ModalSurface'
import type { ServerRule } from '../api/contracts'
import { MessageSquare, Mic } from 'lucide-react'
import { CHANNEL_NAME_MAX, CATEGORY_NAME_MAX, CHANNEL_DESCRIPTION_MAX, SERVER_NAME_MAX, parseInviteInput } from './appLayoutModel'

type JoinRules = { code: string; rules: ServerRule[]; accepted: boolean }

export interface ServerCreationDialogsProps {
    activeServerId: string | null
    channelCategorySuggestions: string[]
    channelDialogReturnFocusRef: RefObject<HTMLElement | null>
    createCategoryError: string | null
    createCategoryName: string
    createChannelCategory: string
    createChannelDescription: string
    createChannelError: string | null
    createChannelName: string
    createChannelType: "text" | "voice"
    createServerError: string | null
    createServerRequestIdRef: RefObject<string | null>
    handleCreateCategory: (e: FormEvent) => Promise<void>
    handleCreateChannel: (e: FormEvent) => Promise<void>
    handleCreateServer: (e: FormEvent) => Promise<void>
    handleJoinServer: (e: FormEvent) => Promise<void>
    handleRenameChannel: (e: FormEvent) => Promise<void>
    inviteCode: string
    isCreatingServer: boolean
    isJoiningServer: boolean
    isMobileViewport: boolean
    joinRules: JoinRules | null
    joinServerError: string | null
    newServerDescription: string
    newServerName: string
    renameChannelDescription: string
    renameChannelError: string | null
    renameChannelName: string
    serverDialogRef: RefObject<HTMLFormElement | null>
    setCreateCategoryError: Dispatch<SetStateAction<string | null>>
    setCreateCategoryName: Dispatch<SetStateAction<string>>
    setCreateChannelCategory: Dispatch<SetStateAction<string>>
    setCreateChannelDescription: Dispatch<SetStateAction<string>>
    setCreateChannelError: Dispatch<SetStateAction<string | null>>
    setCreateChannelName: Dispatch<SetStateAction<string>>
    setCreateChannelType: Dispatch<SetStateAction<"text" | "voice">>
    setCreateServerError: Dispatch<SetStateAction<string | null>>
    setInviteCode: Dispatch<SetStateAction<string>>
    setJoinRules: Dispatch<SetStateAction<JoinRules | null>>
    setJoinServerError: Dispatch<SetStateAction<string | null>>
    setNewServerDescription: Dispatch<SetStateAction<string>>
    setNewServerName: Dispatch<SetStateAction<string>>
    setRenameChannelDescription: Dispatch<SetStateAction<string>>
    setRenameChannelError: Dispatch<SetStateAction<string | null>>
    setRenameChannelId: Dispatch<SetStateAction<string | null>>
    setRenameChannelName: Dispatch<SetStateAction<string>>
    setShowCreateCategory: Dispatch<SetStateAction<boolean>>
    setShowCreateChannel: Dispatch<SetStateAction<boolean>>
    setShowCreateServer: (show: boolean) => void
    setShowJoinServer: (show: boolean) => void
    setShowRenameChannel: Dispatch<SetStateAction<boolean>>
    showCreateCategory: boolean
    showCreateChannel: boolean
    showCreateServer: boolean
    showJoinServer: boolean
    showRenameChannel: boolean
}

/** Moved unchanged out of AppLayout.tsx. */
export default function ServerCreationDialogs({
    activeServerId,
    channelCategorySuggestions,
    channelDialogReturnFocusRef,
    createCategoryError,
    createCategoryName,
    createChannelCategory,
    createChannelDescription,
    createChannelError,
    createChannelName,
    createChannelType,
    createServerError,
    createServerRequestIdRef,
    handleCreateCategory,
    handleCreateChannel,
    handleCreateServer,
    handleJoinServer,
    handleRenameChannel,
    inviteCode,
    isCreatingServer,
    isJoiningServer,
    isMobileViewport,
    joinRules,
    joinServerError,
    newServerDescription,
    newServerName,
    renameChannelDescription,
    renameChannelError,
    renameChannelName,
    serverDialogRef,
    setCreateCategoryError,
    setCreateCategoryName,
    setCreateChannelCategory,
    setCreateChannelDescription,
    setCreateChannelError,
    setCreateChannelName,
    setCreateChannelType,
    setCreateServerError,
    setInviteCode,
    setJoinRules,
    setJoinServerError,
    setNewServerDescription,
    setNewServerName,
    setRenameChannelDescription,
    setRenameChannelError,
    setRenameChannelId,
    setRenameChannelName,
    setShowCreateCategory,
    setShowCreateChannel,
    setShowCreateServer,
    setShowJoinServer,
    setShowRenameChannel,
    showCreateCategory,
    showCreateChannel,
    showCreateServer,
    showJoinServer,
    showRenameChannel,
}: ServerCreationDialogsProps) {
    return (
        <>
            {/* Create Server Modal */}
            {showCreateServer && (
                <div
                    className={`modal-overlay${isMobileViewport ? ' modal-overlay--compact' : ''}`}
                    onClick={() => {
                        if (isCreatingServer) return
                        setShowCreateServer(false)
                        setCreateServerError(null)
                        createServerRequestIdRef.current = null
                    }}
                >
                    <form ref={serverDialogRef} className={`modal${isMobileViewport ? ' modal-compact-mobile' : ''}`} role="dialog" aria-modal="true" aria-labelledby="create-server-dialog-title" tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={handleCreateServer}>
                        <h2 id="create-server-dialog-title">{t('Create a Server')}</h2>
                        {createServerError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{createServerError && t(createServerError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-server-name">{t('Server Name')}</label>
                            <input id="server-creation-dialogs-server-name"
                                type="text"
                                value={newServerName}
                                onChange={(e) => {
                                    setNewServerName(e.target.value)
                                    createServerRequestIdRef.current = null
                                }}
                                placeholder={t('My Awesome Server')}
                                maxLength={SERVER_NAME_MAX}
                                aria-describedby="server-creation-dialogs-server-name-count"
                                autoFocus
                                disabled={isCreatingServer}
                                required
                            />
                            <div id="server-creation-dialogs-server-name-count" className="form-field-counter">
                                {Array.from(newServerName).length}/{SERVER_NAME_MAX}
                            </div>
                        </div>
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-description">{t('Description')}{' '}<span style={{ opacity: 0.6 }}>{t('(optional)')}</span></label>
                            <input id="server-creation-dialogs-description"
                                type="text"
                                value={newServerDescription}
                                onChange={(e) => {
                                    setNewServerDescription(e.target.value)
                                    createServerRequestIdRef.current = null
                                }}
                                placeholder={t('What\'s this server about?')}
                                maxLength={500}
                                disabled={isCreatingServer}
                            />
                        </div>
                        <div className="modal-actions">
                            <button
                                type="button"
                                className="btn btn-secondary"
                                disabled={isCreatingServer}
                                onClick={() => {
                                    if (isCreatingServer) return
                                    setShowCreateServer(false)
                                    setCreateServerError(null)
                                }}
                            >
                                {t('Cancel')}
                            </button>
                            <button type="submit" className="btn btn-primary" disabled={isCreatingServer || !hasVisibleText(newServerName)}>
                                {isCreatingServer ? t('Creating...') : t('Create')}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* Join Server Modal */}
            {showJoinServer && (
                <div className={`modal-overlay${isMobileViewport ? ' modal-overlay--compact' : ''}`} onClick={() => { setShowJoinServer(false); setJoinServerError(null); }}>
                    <form ref={serverDialogRef} className={`modal${isMobileViewport ? ' modal-compact-mobile' : ''}`} role="dialog" aria-modal="true" aria-labelledby="join-server-dialog-title" tabIndex={-1} onClick={(e) => e.stopPropagation()} onSubmit={handleJoinServer}>
                        <h2 id="join-server-dialog-title">{t('Join a Server')}</h2>
                        {joinServerError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{joinServerError && t(joinServerError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-invite-link-or-code">{t('Invite link or code')}</label>
                            <input id="server-creation-dialogs-invite-link-or-code"
                                type="text"
                                value={inviteCode}
                                onChange={(e) => { setInviteCode(e.target.value); setJoinRules(null) }}
                                placeholder={t('Paste an invite link or short code')}
                                autoFocus
                                required
                            />
                            <div className="form-hint">{t('Invite links are preferred. Short codes still work.')}</div>
                        </div>
                        {joinRules && (
                            <InviteRules
                                rules={joinRules.rules}
                                accepted={joinRules.accepted}
                                onAcceptedChange={(accepted) => setJoinRules({ ...joinRules, accepted })}
                            />
                        )}
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowJoinServer(false); setJoinServerError(null); }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary" disabled={!parseInviteInput(inviteCode) || isJoiningServer || joinRules?.accepted === false}>{t('Join')}</button>
                        </div>
                    </form>
                </div>
            )}

            {/* Create Channel Modal */}
            {showCreateChannel && activeServerId && (
                <div className="modal-overlay" onClick={() => { setShowCreateChannel(false); setCreateChannelError(null); setCreateChannelCategory(''); setCreateChannelDescription('') }}>
                    <ModalSurface returnFocusRef={channelDialogReturnFocusRef} as="form" name={t('Create Channel')} className="modal modal-create-channel" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateChannel}>
                        <h2>{t('Create Channel')}</h2>
                        {createChannelError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{createChannelError && t(createChannelError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-channel-name">{t('Channel name')}</label>
                            <input id="server-creation-dialogs-channel-name"
                                type="text"
                                value={createChannelName}
                                onChange={(e) => setCreateChannelName(e.target.value)}
                                placeholder={t('e.g. general')}
                                required
                                maxLength={CHANNEL_NAME_MAX}
                            />
                        </div>
                        <div className="form-group">
                            <label id="create-channel-type-label">{t('Channel type')}</label>
                            <div className="channel-type-selector" role="group" aria-labelledby="create-channel-type-label">
                                <button
                                    type="button"
                                    className={`channel-type-option ${createChannelType === 'text' ? 'channel-type-option--selected' : ''}`}
                                    aria-pressed={createChannelType === 'text'}
                                    onClick={() => setCreateChannelType('text')}
                                >
                                    <MessageSquare size={24} strokeWidth={1.8} />
                                    <span className="channel-type-option__label">{t('Text')}</span>
                                    <span className="channel-type-option__desc">{t('Chat and share files')}</span>
                                </button>
                                <button
                                    type="button"
                                    className={`channel-type-option ${createChannelType === 'voice' ? 'channel-type-option--selected' : ''}`}
                                    aria-pressed={createChannelType === 'voice'}
                                    onClick={() => setCreateChannelType('voice')}
                                >
                                    <Mic size={24} strokeWidth={1.8} />
                                    <span className="channel-type-option__label">{t('Voice')}</span>
                                    <span className="channel-type-option__desc">{t('Talk with voice')}</span>
                                </button>
                            </div>
                        </div>
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-category">{t('Category (optional, default: GENERAL)')}</label>
                            <input id="server-creation-dialogs-category"
                                type="text"
                                value={createChannelCategory}
                                onChange={(e) => setCreateChannelCategory(e.target.value)}
                                placeholder="GENERAL"
                                list="channel-category-suggestions"
                                maxLength={CATEGORY_NAME_MAX}
                            />
                            <datalist id="channel-category-suggestions">
                                {channelCategorySuggestions.map((category) => (
                                    <option key={category} value={category} />
                                ))}
                                </datalist>
                            </div>
                            <div className="form-group">
                                <label htmlFor="server-creation-dialogs-description-2">{t('Description (optional)')}</label>
                                <AutoGrowTextarea id="server-creation-dialogs-description-2"
                                    value={createChannelDescription}
                                    onChange={(e) => setCreateChannelDescription(e.target.value)}
                                    placeholder={t('What is this channel for?')}
                                    maxLength={CHANNEL_DESCRIPTION_MAX}
                                    rows={3}
                                />
                            </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowCreateChannel(false); setCreateChannelError(null); setCreateChannelCategory(''); setCreateChannelDescription('') }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary">{t('Create Channel')}</button>
                        </div>
                    </ModalSurface>
                </div>
            )}

            {/* Create Category Modal */}
            {showCreateCategory && activeServerId && (
                <div className="modal-overlay" onClick={() => { setShowCreateCategory(false); setCreateCategoryError(null) }}>
                    <ModalSurface returnFocusRef={channelDialogReturnFocusRef} as="form" name={t('Create Category')} className="modal modal-create-channel" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateCategory}>
                        <h2>{t('Create Category')}</h2>
                        {createCategoryError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{createCategoryError && t(createCategoryError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-category-name">{t('Category name')}</label>
                            <input id="server-creation-dialogs-category-name"
                                type="text"
                                value={createCategoryName}
                                onChange={(e) => setCreateCategoryName(e.target.value)}
                                placeholder={t('e.g. Squad 1')}
                                required
                                maxLength={CATEGORY_NAME_MAX}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowCreateCategory(false); setCreateCategoryError(null); }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary">{t('Create Category')}</button>
                        </div>
                    </ModalSurface>
                </div>
            )}

            {/* Rename Channel Modal */}
            {showRenameChannel && (
                <div className="modal-overlay" onClick={() => { setShowRenameChannel(false); setRenameChannelError(null); setRenameChannelId(null); setRenameChannelDescription('') }}>
                    <ModalSurface returnFocusRef={channelDialogReturnFocusRef} as="form" name={t('Edit Channel')} className="modal" onClick={(e) => e.stopPropagation()} onSubmit={handleRenameChannel}>
                        <h2>{t('Edit Channel')}</h2>
                        {renameChannelError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{renameChannelError && t(renameChannelError)}</div>
                        )}
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-channel-name-2">{t('Channel Name')}</label>
                            <input id="server-creation-dialogs-channel-name-2"
                                type="text"
                                value={renameChannelName}
                                onChange={(e) => setRenameChannelName(e.target.value)}
                                placeholder="new-channel-name"
                                required
                                maxLength={CHANNEL_NAME_MAX}
                            />
                        </div>
                        <div className="form-group">
                            <label htmlFor="server-creation-dialogs-description-3">{t('Description')}</label>
                            <AutoGrowTextarea id="server-creation-dialogs-description-3"
                                value={renameChannelDescription}
                                onChange={(e) => setRenameChannelDescription(e.target.value)}
                                placeholder={t('What is this channel for?')}
                                rows={3}
                                maxLength={CHANNEL_DESCRIPTION_MAX}
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowRenameChannel(false); setRenameChannelError(null); setRenameChannelId(null); setRenameChannelDescription('') }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary">{t('Save')}</button>
                        </div>
                    </ModalSurface>
                </div>
            )}
        </>
    )
}
