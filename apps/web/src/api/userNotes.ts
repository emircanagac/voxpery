import { apiFetch } from './client'
import type { AuthToken } from './contracts'

export interface UserNote {
    note: string | null
    updated_at: string | null
}

/** Ids of the servers and friends the viewer has in common with someone. */
export interface Mutuals {
    server_ids: string[]
    friend_ids: string[]
}

export const mutualsApi = {
    get: (userId: string, token: AuthToken) =>
        apiFetch<Mutuals>(`/api/users/${encodeURIComponent(userId)}/mutuals`, { token }),
}

export const userNoteApi = {
    get: (userId: string, token: AuthToken) =>
        apiFetch<UserNote>(`/api/users/${encodeURIComponent(userId)}/note`, { token }),

    save: (userId: string, note: string, token: AuthToken) =>
        apiFetch<UserNote>(`/api/users/${encodeURIComponent(userId)}/note`, {
            method: 'PUT',
            body: { note },
            token,
        }),
}
