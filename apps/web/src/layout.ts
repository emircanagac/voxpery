// Keep these boundaries aligned with the media queries in styles/ (docs/DEVELOPMENT.md lists them).

/** Phones, upright or on their side, and windows as narrow as one: one column, the lists open over it. */
export const COMPACT_LAYOUT_MEDIA_QUERY = '(max-width: 619px), (max-width: 959px) and (max-height: 499px)'

/** Windows without room for a right column, such as half a screen at 125%, and everything compact. */
export const NARROW_LAYOUT_MEDIA_QUERY = '(max-width: 899px), (max-width: 959px) and (max-height: 499px)'

/** The public pages keep a boundary of their own (styles/about.css, styles/compare.css). */
export const PUBLIC_SITE_COMPACT_QUERY = '(max-width: 959px)'
