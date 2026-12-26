import { COMPACT_LAYOUT_MEDIA_QUERY, NARROW_LAYOUT_MEDIA_QUERY } from '../layout'
import { useMediaQuery } from './useMediaQuery'

export function useCompactLayout() {
  return useMediaQuery(COMPACT_LAYOUT_MEDIA_QUERY)
}

/** True for compact layouts too. */
export function useNarrowLayout() {
  return useMediaQuery(NARROW_LAYOUT_MEDIA_QUERY)
}
