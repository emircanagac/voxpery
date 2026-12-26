import { useEffect, useEffectEvent, useState, type RefObject } from 'react'
import { t } from '../i18n'
import { useToastStore } from '../stores/toast'

// A picture of the page itself also counts as a file to the browser while it is dragged.
let draggingOwnContent = false

function carriesFiles(event: DragEvent): boolean {
  return !draggingOwnContent && Array.from(event.dataTransfer?.types ?? []).includes('Files')
}

/** Keeps the browser from leaving the app to open a file dropped where nothing takes it. */
export function ignoreStrayFileDrops(): void {
  window.addEventListener('dragstart', () => { draggingOwnContent = true }, true)
  window.addEventListener('dragend', () => { draggingOwnContent = false }, true)
  const ignore = (event: DragEvent) => {
    if (event.defaultPrevented || !carriesFiles(event)) return
    // A file field takes dropped files by itself.
    if (event.target instanceof HTMLInputElement && event.target.type === 'file') return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'none'
  }
  window.addEventListener('dragover', ignore)
  window.addEventListener('drop', ignore)
}

/** The dropped files without folders, which have no content of their own to send. */
function droppedFiles(transfer: DataTransfer): { files: File[]; folders: number } {
  const files: File[] = []
  let folders = 0
  for (const item of Array.from(transfer.items)) {
    if (item.kind !== 'file') continue
    if (item.webkitGetAsEntry?.()?.isDirectory) {
      folders += 1
      continue
    }
    const file = item.getAsFile()
    if (file) files.push(file)
  }
  return { files, folders }
}

/** Takes files dropped on an element; true while files are held over it. */
export function useFileDrop(targetRef: RefObject<HTMLElement | null>, enabled: boolean, onFiles: (files: File[]) => void): boolean {
  const [held, setHeld] = useState(false)

  const takeFiles = useEffectEvent((transfer: DataTransfer) => {
    const { files, folders } = droppedFiles(transfer)
    if (folders > 0) {
      useToastStore.getState().pushToast({
        level: 'error',
        title: t('Upload blocked'),
        message: t('A folder cannot be added. Open it and drop the files inside.'),
      })
    }
    if (files.length > 0) onFiles(files)
  })

  useEffect(() => {
    const target = targetRef.current
    if (!enabled || !target) return
    const over = (event: DragEvent) => {
      if (!carriesFiles(event) || !event.dataTransfer) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setHeld(true)
    }
    const leave = (event: DragEvent) => {
      if (!(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) setHeld(false)
    }
    const drop = (event: DragEvent) => {
      setHeld(false)
      if (!carriesFiles(event) || !event.dataTransfer) return
      event.preventDefault()
      takeFiles(event.dataTransfer)
    }
    target.addEventListener('dragenter', over)
    target.addEventListener('dragover', over)
    target.addEventListener('dragleave', leave)
    target.addEventListener('drop', drop)
    return () => {
      target.removeEventListener('dragenter', over)
      target.removeEventListener('dragover', over)
      target.removeEventListener('dragleave', leave)
      target.removeEventListener('drop', drop)
      setHeld(false)
    }
  }, [enabled, targetRef])

  return held
}
