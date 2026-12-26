import { useCallback, useEffect, useState } from 'react'
import { serverApi, type ServerReportEntry } from '../../../api'
import { t } from '../../../i18n'
import { useAuthStore } from '../../../stores/auth'

export interface ServerReports {
  entries: ServerReportEntry[] | null
  error: string | null
  refresh: () => Promise<void>
}

/** The reports of a server, loaded with its settings so that the open ones can be counted there. */
export function useServerReports(serverId: string, enabled: boolean): ServerReports {
  const token = useAuthStore((state) => state.token)
  const [entries, setEntries] = useState<ServerReportEntry[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      setEntries(await serverApi.listReports(serverId, token))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t('Failed to load reports.'))
    }
  }, [serverId, token])

  useEffect(() => {
    if (enabled) void refresh()
  }, [enabled, refresh])

  return { entries, error, refresh }
}
