import { apiFetch } from './client'
import type { AuthToken, BlockedUser } from './contracts'

export const blockApi = {
    list: (token: AuthToken) =>
        apiFetch<BlockedUser[]>('/api/blocks', { token }),

    block: (userId: string, token: AuthToken) =>
        apiFetch<void>(`/api/blocks/${userId}`, { method: 'PUT', token }),

    unblock: (userId: string, token: AuthToken) =>
        apiFetch<void>(`/api/blocks/${userId}`, { method: 'DELETE', token }),
}
