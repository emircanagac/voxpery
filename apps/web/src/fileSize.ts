export function fileSize(size: number) {
  if (size < 1024) return `${size} B`
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`
  return `${(size / (1024 * 1024)).toFixed(1)} MB`
}

/** "PDF" for `plan.pdf`; empty when the name has no ending that says what the file is. */
export function fileExtension(name: string) {
  return /[^.]\.([a-z0-9]{1,5})$/i.exec(name.trim())?.[1].toUpperCase() ?? ''
}
