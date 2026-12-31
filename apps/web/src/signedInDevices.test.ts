import { describe, expect, it } from 'vitest'
import { deviceName, lastActive } from './signedInDevices'

describe('signed-in devices', () => {
  it('names a device after its browser and system, leaving out what is unknown', () => {
    expect(deviceName({ client: 'chrome', platform: 'windows' })).toBe('Chrome on Windows')
    expect(deviceName({ client: 'app', platform: 'macos' })).toBe('Voxpery app on Mac')
    expect(deviceName({ client: 'safari', platform: 'unknown' })).toBe('Safari')
    expect(deviceName({ client: 'something-new', platform: 'linux' })).toBe('Unknown browser on Linux')
  })

  it('says when a device was last in use', () => {
    const now = new Date(2026, 9, 20, 15, 0).getTime()
    const at = (hours: number, active = false) => lastActive({ active, last_used_at: new Date(now - hours * 3_600_000).toISOString() }, now)
    expect(at(0, true)).toBe('Active now')
    expect(at(0.2)).toBe('Active 12 minutes ago')
    expect(at(2)).toBe('Active 2 hours ago')
    expect(at(20)).toBe('Active 20 hours ago')
    expect(at(30)).toBe('Active yesterday')
    expect(at(24 * 10)).toBe('Active on Oct 10, 2026')
  })
})
