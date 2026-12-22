import { useEffect, useState } from 'react'
import { t } from '../i18n'
import type { AvatarDrawingId } from '../avatarDrawings'

const drawingNames = (): Record<AvatarDrawingId, string> => ({
  cat: t('Cat'),
  panda: t('Panda'),
  rabbit: t('Rabbit'),
  bear: t('Bear'),
  frog: t('Frog'),
  penguin: t('Penguin'),
  koala: t('Koala'),
  fox: t('Fox'),
  dog: t('Dog'),
  owl: t('Owl'),
  pig: t('Pig'),
  lion: t('Lion'),
})

/** Drawings to use as a profile photo; a click saves the drawing. */
export default function AvatarDrawingPicker({ id, onSave }: { id?: string; onSave: (dataUrl: string) => Promise<boolean> }) {
  const [drawings, setDrawings] = useState<typeof import('../avatarDrawings') | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState<AvatarDrawingId | null>(null)
  const names = drawingNames()

  useEffect(() => {
    let cancelled = false
    import('../avatarDrawings').then(
      (loaded) => { if (!cancelled) setDrawings(loaded) },
      () => { if (!cancelled) setFailed(true) },
    )
    return () => { cancelled = true }
  }, [])

  const choose = async (id: AvatarDrawingId) => {
    if (!drawings || saving) return
    setSaving(id)
    setFailed(false)
    try {
      await onSave(await drawings.renderDrawing(id))
    } catch (error) {
      console.error('Failed to draw the profile photo:', error)
      setFailed(true)
    } finally {
      setSaving(null)
    }
  }

  return (
    <div id={id} className="avatar-drawings" role="group" aria-label={t('Drawings to use as your photo')}>
      {drawings && (Object.keys(names) as AvatarDrawingId[]).map((drawing) => (
        <button
          key={drawing}
          type="button"
          className="avatar-drawings__choice"
          aria-label={t('Use the {{name}} drawing', { name: names[drawing] })}
          title={names[drawing]}
          aria-busy={saving === drawing}
          aria-disabled={saving !== null}
          onClick={() => void choose(drawing)}
        >
          <img src={drawings.drawingUrl(drawing)} alt="" width={48} height={48} />
        </button>
      ))}
      {failed && <p className="profile-avatar-editor__error" role="alert">{t('Could not load the drawings. Try again.')}</p>}
    </div>
  )
}
