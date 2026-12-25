import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAttachmentDrafts } from './useAttachmentDrafts'

const uploadFile = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ attachmentApi: { uploadFile } }))

const files = (...names: string[]) => names.map((name) => new File(['x'], name, { type: 'text/plain' })) as unknown as FileList
const uploaded = (name: string) => ({ id: `id-${name}`, name, url: `/uploads/${name}`, size: 1, type: 'text/plain' })
const open = (conversationId: string) => renderHook(({ id }) => useAttachmentDrafts('me', id, null), { initialProps: { id: conversationId } })

describe('useAttachmentDrafts', () => {
  beforeEach(() => { uploadFile.mockReset() })

  it('keeps files with their conversation and finishes their upload in the background', async () => {
    let finish: (item: unknown) => void = () => {}
    uploadFile.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { result, rerender } = open('general')
    await act(async () => { void result.current.add(files('notes.txt')) })
    expect(result.current.attachments).toMatchObject([{ name: 'notes.txt', uploadStatus: 'uploading' }])

    rerender({ id: 'random' })
    expect(result.current.attachments).toEqual([])
    await act(async () => finish(uploaded('notes.txt')))
    expect(result.current.attachments).toEqual([])

    rerender({ id: 'general' })
    expect(result.current.attachments).toMatchObject([{ id: 'id-notes.txt', uploadStatus: 'uploaded' }])
    act(() => result.current.clear('general'))
    expect(result.current.attachments).toEqual([])
  })

  it('marks a failed upload, and a retry finishes it', async () => {
    uploadFile.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(uploaded('a.txt'))
    const { result } = open('general')
    await act(async () => { await result.current.add(files('a.txt')) })
    expect(result.current.attachments).toMatchObject([{ uploadStatus: 'failed' }])
    await act(async () => { await result.current.retry(result.current.attachments[0].localId) })
    expect(result.current.attachments).toMatchObject([{ uploadStatus: 'uploaded' }])
  })

  it('sends every file by itself, so a refused one only marks itself', async () => {
    uploadFile.mockImplementation((file: File) => (file.name === 'c.html'
      ? Promise.reject(new Error('ATTACHMENT_REFUSED:Not this one'))
      : Promise.resolve(uploaded(file.name))))
    const { result } = open('general')
    await act(async () => { await result.current.add(files('a.txt', 'c.html', 'b.txt')) })
    expect(result.current.attachments).toMatchObject([
      { name: 'a.txt', uploadStatus: 'uploaded' },
      { name: 'c.html', uploadStatus: 'failed', uploadError: 'Not this one', refused: true },
      { name: 'b.txt', uploadStatus: 'uploaded' },
    ])
  })

  it('takes at most four files', async () => {
    uploadFile.mockImplementation((file: File) => Promise.resolve(uploaded(file.name)))
    const { result } = open('general')
    await act(async () => { await result.current.add(files('1', '2', '3', '4', '5')) })
    expect(result.current.attachments).toHaveLength(4)
  })
})
