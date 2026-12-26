import { act, createEvent, fireEvent, render, screen } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useToastStore } from '../stores/toast'
import { ignoreStrayFileDrops } from '../strayFileDrops'
import { useFileDrop } from './useFileDrop'

ignoreStrayFileDrops()

const file = new File(['x'], 'sunset.png', { type: 'image/png' })
const entry = (value: File | null, isDirectory = false) => ({
  kind: 'file', getAsFile: () => value, webkitGetAsEntry: () => ({ isDirectory }),
})
const holding = (...items: unknown[]) => ({ dataTransfer: { types: ['Files'], items, dropEffect: 'none' } })

/** jsdom has no drag events, so where the pointer went is added by hand. */
function leaveFor(from: Element, to: Element) {
  const event = createEvent.dragLeave(from)
  Object.defineProperty(event, 'relatedTarget', { value: to })
  fireEvent(from, event)
}

function Chat({ enabled = true, onFiles }: { enabled?: boolean; onFiles: (files: File[]) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const held = useFileDrop(ref, enabled, onFiles)
  return <><div ref={ref} data-testid="chat"><p>message</p>{held && 'drop here'}</div><input type="file" data-testid="field" /><aside>list</aside></>
}

afterEach(() => useToastStore.setState({ toasts: [] }))

describe('useFileDrop', () => {
  it('takes the files dropped on the conversation and shows where they go meanwhile', () => {
    const onFiles = vi.fn()
    render(<Chat onFiles={onFiles} />)
    const chat = screen.getByTestId('chat')
    expect(fireEvent.dragOver(screen.getByText('message'), holding(entry(file)))).toBe(false)
    expect(chat).toHaveTextContent('drop here')
    leaveFor(chat, screen.getByText('message'))
    expect(chat).toHaveTextContent('drop here')
    leaveFor(chat, screen.getByText('list'))
    expect(chat).not.toHaveTextContent('drop here')

    fireEvent.dragOver(chat, holding(entry(file)))
    expect(fireEvent.drop(chat, holding(entry(file), entry(file)))).toBe(false)
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([file, file])
    expect(chat).not.toHaveTextContent('drop here')
  })

  it('leaves folders out and says so', () => {
    const onFiles = vi.fn()
    render(<Chat onFiles={onFiles} />)
    act(() => { fireEvent.drop(screen.getByTestId('chat'), holding(entry(null, true))) })
    expect(onFiles).not.toHaveBeenCalled()
    expect(useToastStore.getState().toasts).toHaveLength(1)
    act(() => { fireEvent.drop(screen.getByTestId('chat'), holding(entry(null, true), entry(file))) })
    expect(onFiles).toHaveBeenCalledExactlyOnceWith([file])
  })

  it('takes nothing where sending is not allowed, and no file dropped elsewhere opens in the browser', () => {
    const onFiles = vi.fn()
    render(<Chat enabled={false} onFiles={onFiles} />)
    const chat = screen.getByTestId('chat')
    // `false` means that the browser's own handling, opening the file, is prevented.
    expect(fireEvent.dragOver(chat, holding(entry(file)))).toBe(false)
    expect(chat).not.toHaveTextContent('drop here')
    expect(fireEvent.drop(chat, holding(entry(file)))).toBe(false)
    expect(fireEvent.drop(screen.getByText('list'), holding(entry(file)))).toBe(false)
    expect(onFiles).not.toHaveBeenCalled()
    // File fields and drags without files are left alone.
    expect(fireEvent.drop(screen.getByTestId('field'), holding(entry(file)))).toBe(true)
    expect(fireEvent.drop(screen.getByText('list'), { dataTransfer: { types: ['text/plain'], items: [] } })).toBe(true)
  })

  it('does not take a picture that is dragged from the page itself', () => {
    const onFiles = vi.fn()
    render(<Chat onFiles={onFiles} />)
    const chat = screen.getByTestId('chat')
    fireEvent.dragStart(screen.getByText('list'))
    fireEvent.dragOver(chat, holding(entry(file)))
    expect(chat).not.toHaveTextContent('drop here')
    fireEvent.drop(chat, holding(entry(file)))
    expect(onFiles).not.toHaveBeenCalled()
    fireEvent.dragEnd(screen.getByText('list'))
    fireEvent.drop(chat, holding(entry(file)))
    expect(onFiles).toHaveBeenCalledOnce()
  })
})
