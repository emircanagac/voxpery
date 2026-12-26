import { COMPACT_LAYOUT_MEDIA_QUERY } from '../layout'
import { useMediaQuery } from './useMediaQuery'

export function useCompactLayout() {
  return useMediaQuery(COMPACT_LAYOUT_MEDIA_QUERY)
}
