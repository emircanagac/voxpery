import { t } from '../i18n'
import { useEffect, useId, useRef, useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { userNoteApi } from '../api/userNotes'
import { useAuthStore } from '../stores/auth'
import AutoGrowTextarea from './AutoGrowTextarea'

const MAX_NOTE_LENGTH = 1000

/** Open note fields: the DM panel and a profile card can show the same person's note at once. */
const openFields = new Set<(userId: string, note: string) => void>()

interface MemberNoteFieldProps {
  userId: string
  username: string
  autoFocus?: boolean
  /** In the profile card: one framed box with its heading and hint on the same line. */
  framed?: boolean
}

/** The viewer's private note about a member; saved on blur and when the profile closes. */
export default function MemberNoteField({ userId, username, autoFocus, framed }: MemberNoteFieldProps) {
  const token = useAuthStore((state) => state.token)
  const [note, setNote] = useState('')
  const [status, setStatus] = useState<'loading' | 'unavailable' | 'ready' | 'saved' | 'failed'>('loading')
  const inputId = useId()
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const savedRef = useRef('')
  const draftRef = useRef('')
  const loadedRef = useRef(false)

  useEffect(() => {
    let active = true
    userNoteApi.get(userId, token)
      .then((result) => {
        if (!active) return
        savedRef.current = result.note ?? ''
        draftRef.current = result.note ?? ''
        loadedRef.current = true
        setNote(result.note ?? '')
        setStatus('ready')
      })
      .catch(() => { if (active) setStatus('unavailable') })
    return () => { active = false }
  }, [userId, token])

  const loaded = status !== 'loading'
  useEffect(() => {
    if (loaded && autoFocus) inputRef.current?.focus()
  }, [loaded, autoFocus])

  const saveRef = useRef(async () => false)
  useEffect(() => {
    saveRef.current = async () => {
      const value = draftRef.current.trim()
      if (!loadedRef.current || value === savedRef.current) return false
      await userNoteApi.save(userId, value, token)
      savedRef.current = value
      openFields.forEach((update) => update(userId, value))
      return true
    }
  }, [userId, token])
  useEffect(() => {
    const update = (savedUserId: string, value: string) => {
      // Text being written here is kept; it is saved over the other field's note.
      if (savedUserId !== userId || !loadedRef.current || draftRef.current.trim() !== savedRef.current) return
      savedRef.current = value
      draftRef.current = value
      setNote(value)
    }
    openFields.add(update)
    return () => { openFields.delete(update) }
  }, [userId])
  useEffect(() => () => { void saveRef.current().catch(() => { }) }, [])

  return (
    <div className={framed ? 'member-profile-note' : 'member-profile-section'}>
      <label className="member-profile-section-title" htmlFor={inputId}>{framed ? t('Your note') : t('Note')}</label>
      <AutoGrowTextarea
        id={inputId}
        ref={inputRef}
        className="member-profile-note-input"
        maxLength={MAX_NOTE_LENGTH}
        placeholder={t('Add a note about {{username}}', { username })}
        value={note}
        disabled={status === 'loading' || status === 'unavailable'}
        onChange={(event) => {
          draftRef.current = event.target.value
          setNote(event.target.value)
          setStatus('ready')
        }}
        onBlur={() => {
          saveRef.current()
            .then((saved) => { if (saved) setStatus('saved') })
            .catch(() => setStatus('failed'))
        }}
      />
      <div className="member-profile-note-hint" role="status">
        {framed && status !== 'unavailable' && status !== 'failed' && <LockKeyhole size={12} aria-hidden="true" />}
        {status === 'unavailable' ? t('Could not load this note. Try again later.') : status === 'failed' ? t('Could not save this note. Try again.') : status === 'saved' ? t('Saved. Only you can see this note.') : t('Only you can see this note.')}
      </div>
    </div>
  )
}
