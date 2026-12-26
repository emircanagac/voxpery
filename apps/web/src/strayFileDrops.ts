// A picture of the page itself also counts as a file to the browser while it is dragged.
let draggingOwnContent = false

export function carriesFiles(event: DragEvent): boolean {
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
