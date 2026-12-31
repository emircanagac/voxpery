import { t } from '../i18n'
import { type FormEvent, type RefObject, type Dispatch, type SetStateAction } from 'react'
import InviteRules from '../components/InviteRules'
import ModalSurface from '../components/ModalSurface'
import CloseOnBack from '../components/CloseOnBack'
import type { ServerRule } from '../api/contracts'
import { CATEGORY_NAME_MAX, parseInviteInput } from './appLayoutModel'

type JoinRules = { code: string; rules: ServerRule[]; accepted: boolean }

export interface ServerCreationDialogsProps {
    activeServerId: string | null
    channelDialogReturnFocusRef: RefObject<HTMLElement | null>
    createCategoryError: string | null
    createCategoryName: string
    handleCreateCategory: (e: FormEvent) => Promise<void>
    handleJoinServer: (e: FormEvent) => Promise<void>
    inviteCode: string
    isJoiningServer: boolean
    isMobileViewport: boolean
    joinRules: JoinRules | null
    joinServerError: string | null
    serverDialogRef: RefObject<HTMLFormElement | null>
    setCreateCategoryError: Dispatch<SetStateAction<string | null>>
    setCreateCategoryName: Dispatch<SetStateAction<string>>
    setInviteCode: Dispatch<SetStateAction<string>>
    setJoinRules: Dispatch<SetStateAction<JoinRules | null>>
    setJoinServerError: Dispatch<SetStateAction<string | null>>
    setShowCreateCategory: Dispatch<SetStateAction<boolean>>
    setShowJoinServer: (show: boolean) => void
    showCreateCategory: boolean
    showJoinServer: boolean
}

/** Moved unchanged out of AppLayout.tsx. */
export default function ServerCreationDialogs({
    activeServerId,
    channelDialogReturnFocusRef,
    createCategoryError,
    createCategoryName,
    handleCreateCategory,
    handleJoinServer,
    inviteCode,
    isJoiningServer,
    isMobileViewport,
    joinRules,
    joinServerError,
    serverDialogRef,
    setCreateCategoryError,
    setCreateCategoryName,
    setInviteCode,
    setJoinRules,
    setJoinServerError,
    setShowCreateCategory,
    setShowJoinServer,
    showCreateCategory,
    showJoinServer,
}: ServerCreationDialogsProps) {
    return (
        <>
            {/* Join Server Modal */}
            {showJoinServer && (
                <div className={`modal-overlay${isMobileViewport ? ' modal-overlay--compact' : ''}`} onClick={() => { setShowJoinServer(false); setJoinServerError(null); }}>
                    <CloseOnBack onClose={() => { setShowJoinServer(false); setJoinServerError(null); }} />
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

            {/* Create Category Modal */}
            {showCreateCategory && activeServerId && (
                <div className="modal-overlay" onClick={() => { setShowCreateCategory(false); setCreateCategoryError(null) }}>
                    <CloseOnBack onClose={() => { setShowCreateCategory(false); setCreateCategoryError(null) }} />
                    <ModalSurface returnFocusRef={channelDialogReturnFocusRef} as="form" name={t('Create Category')} className="modal modal-create-channel" onClick={(e) => e.stopPropagation()} onSubmit={handleCreateCategory}>
                        <h2>{t('Create Category')}</h2>
                        {createCategoryError && (
                            <div className="auth-error" role="alert" style={{ marginBottom: 16 }}>{createCategoryError && t(createCategoryError)}</div>
                        )}
                        <div className="form-group">
                            <div className="settings-field__head">
                                <label htmlFor="server-creation-dialogs-category-name">{t('Category name')}</label>
                                <span id="category-name-count">{Array.from(createCategoryName).length}/{CATEGORY_NAME_MAX}</span>
                            </div>
                            <input id="server-creation-dialogs-category-name"
                                type="text"
                                value={createCategoryName}
                                onChange={(e) => setCreateCategoryName(e.target.value)}
                                placeholder={t('e.g. Squad 1')}
                                required
                                maxLength={CATEGORY_NAME_MAX}
                                aria-describedby="category-name-count"
                            />
                        </div>
                        <div className="modal-actions">
                            <button type="button" className="btn btn-secondary" onClick={() => { setShowCreateCategory(false); setCreateCategoryError(null); }}>{t('Cancel')}</button>
                            <button type="submit" className="btn btn-primary">{t('Create Category')}</button>
                        </div>
                    </ModalSurface>
                </div>
            )}

        </>
    )
}
