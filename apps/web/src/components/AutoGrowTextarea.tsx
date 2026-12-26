import { useEffect, useImperativeHandle, useLayoutEffect, useRef, type ComponentProps } from 'react'

/** Makes the field as high as its text. The highest it gets is its `max-height` in the style sheet. */
function fitToText(field: HTMLTextAreaElement) {
    const row = field.parentElement
    if (!field.value || !row) {
        field.style.height = ''
        field.style.overflowY = ''
        return
    }
    // The field is as high as its `rows` while it is measured. Its row keeps the height meanwhile, or the
    // message list beside it would grow for a moment and lose its place.
    const rowMinHeight = row.style.minHeight
    row.style.minHeight = `${row.getBoundingClientRect().height}px`
    const { scrollTop } = field
    field.style.height = 'auto'
    field.style.overflowY = 'hidden'
    const borders = field.offsetHeight - field.clientHeight
    field.style.height = `${field.scrollHeight + borders}px`
    if (field.scrollHeight > field.clientHeight + 1) field.style.overflowY = 'auto'
    field.scrollTop = scrollTop
    row.style.minHeight = rowMinHeight
}

type Props = Omit<ComponentProps<'textarea'>, 'value'> & { value: string }

/** A text field, one line high unless `rows` says more, that grows with its text, however the text or the width changes. */
export default function AutoGrowTextarea({ ref, value, rows = 1, ...props }: Props) {
    const fieldRef = useRef<HTMLTextAreaElement>(null)
    useImperativeHandle(ref, () => fieldRef.current!, [])

    useLayoutEffect(() => {
        if (fieldRef.current) fitToText(fieldRef.current)
    }, [value])

    // Focus on opening puts the caret at the start; writing goes on at the end of the text.
    const { autoFocus } = props
    useLayoutEffect(() => {
        const field = fieldRef.current
        if (autoFocus && field) field.setSelectionRange(field.value.length, field.value.length)
    }, [autoFocus])

    useEffect(() => {
        const field = fieldRef.current
        if (!field || typeof ResizeObserver === 'undefined') return
        let width = field.clientWidth
        const observer = new ResizeObserver(() => {
            if (field.clientWidth === width) return
            width = field.clientWidth
            fitToText(field)
        })
        observer.observe(field)
        return () => observer.disconnect()
    }, [])

    return <textarea ref={fieldRef} value={value} rows={rows} {...props} />
}
