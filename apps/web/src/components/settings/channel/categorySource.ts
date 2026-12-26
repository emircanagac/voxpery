import { channelApi } from '../../../api'
import type { OverrideSource } from './PermissionOverrides'

export const categorySource = (serverId: string, category: string, token: string | null): OverrideSource => ({
  id: `category:${category}`,
  list: () => channelApi.getCategoryOverrides(serverId, category, token),
  save: (roleId, allow, deny) => channelApi.updateCategoryOverride(serverId, category, roleId, allow, deny, token),
})
