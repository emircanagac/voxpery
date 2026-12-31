export function nativeUrl(value) {
  const url = new URL(value)
  if (['postgres', 'redis', 'localhost'].includes(url.hostname)) url.hostname = '127.0.0.1'
  if (!['127.0.0.1', '[::1]'].includes(url.hostname)) {
    throw new Error('Local QA requires loopback database and Redis URLs.')
  }
  return url.toString()
}

/** Adds `REDIS_PASSWORD` to an address without one, as the server does (`redis_connection_info`). */
export function withRedisPassword(value, password) {
  const url = new URL(value)
  // The setter percent-encodes most characters but leaves "%" alone, so encode the password first.
  if (password && !url.password) url.password = encodeURIComponent(password)
  return url.toString()
}
