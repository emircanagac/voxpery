import { createElement, Fragment, type ReactNode } from 'react'
import { lookup } from './i18n'

/** Like `t`, with placeholders that are elements (a name in bold, a link). */
export function tRich(text: string, values: Record<string, ReactNode>): ReactNode[] {
    return lookup(text).split(/(\{\{\w+\}\})/).filter(Boolean).map((part, index) => {
        const name = /^\{\{(\w+)\}\}$/.exec(part)?.[1]
        return createElement(Fragment, { key: index }, name !== undefined && name in values ? values[name] : part)
    })
}
