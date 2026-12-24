import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useAttachmentDrafts } from './useAttachmentDrafts'

const uploadFiles = vi.hoisted(() => vi.fn())
vi.mock('../api', () => ({ attachmentApi: { uploadFiles } }))

const files = (...names: string[]) => names.map((name) => new File(['x'], name, { type: 'text/plain' })) as unknown as FileList
const uploaded = (name: string) => ({ id: `id-${name}`, name, url: `/uploads/${name}`, size: 1, type: 'text/plain' })
const open = (conversationId: string) => renderHook(({ id }) => useAttachmentDrafts('me', id, null), { initialProps: { id: conversationId } })

describe('useAttachmentDrafts', () => {
  beforeEach(() => { uploadFiles.mockReset() })

  it('keeps files with their conversation and finishes their upload in the background', async () => {
    let finish: (items: unknown[]) => void = () => {}
    uploadFiles.mockReturnValue(new Promise((resolve) => { finish = resolve }))
    const { result, rerender } = open('general')
    await act(async () => { void result.current.add(files('notes.txt')) })
    expect(result.current.attachments).toMatchObject([{ name: 'notes.txt', uploadStatus: 'uploading' }])

    rerender({ id: 'random' })
    expect(result.current.attachments).toEqual([])
    await act(async () => finish([uploaded('notes.txt')]))
    expect(result.current.attachments).toEqual([])

    rerender({ id: 'general' })
    expect(result.current.attachments).toMatchObject([{ id: 'id-notes.txt', uploadStatus: 'uploaded' }])
    act(() => result.current.clear('general'))
    expect(result.current.attachments).toEqual([])
  })

  it('marks a failed upload, and a retry finishes it', async () => {
    uploadFiles.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce([uploaded('a.txt')])
    const { result } = open('general')
    await act(async () => { await result.current.add(files('a.txt')) })
    expect(result.current.attachments).toMatchObject([{ uploadStatus: 'failed' }])
    await act(async () => { await result.current.retry(result.current.attachments[0].localId) })
    expect(result.current.attachments).toMatchObject([{ uploadStatus: 'uploaded' }])
  })

  it('takes at most four files', async () => {
    uploadFiles.mockImplementation((sent: File[]) => Promise.resolve(sent.map((file) => uploaded(file.name))))
    const { result } = open('general')
    await act(async () => { await result.current.add(files('1', '2', '3', '4', '5')) })
    expect(result.current.attachments).toHaveLength(4)
  })
})
