/**
 * Largest file for a profile photo, banner or server icon, moving GIFs included. The server
 * enforces the same number (MAX_PROFILE_IMAGE_BYTES in avatar_images.rs).
 */
export const MAX_PROFILE_IMAGE_MB = 5
export const MAX_PROFILE_IMAGE_BYTES = MAX_PROFILE_IMAGE_MB * 1024 * 1024
