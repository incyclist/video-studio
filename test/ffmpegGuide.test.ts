import { expect, test } from 'vitest'
import { lacksH265, problemOf, providerFor } from '../src/core/ffmpegGuide'

test('one download per system', () => {
    const file = (platform: string, arch: string) => { const p = providerFor({ platform, arch }); return [p.site, p.file, p.where[1]].join(' | ') }
    expect(file('win32', 'x64')).toContain('ffmpeg-release-essentials.zip')
    expect(file('darwin', 'arm64')).toContain('macOS (Apple Silicon/arm64)')
    expect(file('darwin', 'x64')).toContain('macOS (Intel/amd64)')
    expect(file('linux', 'x64')).toContain('linux64-gpl')
    expect(providerFor({ platform: 'linux', arch: 'x64' }).copy).toBe(true)
})

test('why a file cannot be used', () => {
    expect((['not-ffmpeg', 'no-ffmpeg-in-archive', 'unreadable'] as const).map(problemOf)).toEqual(['wrong', 'wrong', 'wrong'])
    expect((['blocked', 'too-old', 'no-encoder'] as const).map(problemOf)).toEqual(['blocked', 'too-old', 'encoder'])
})

test('H.265 is only missing if a working ffmpeg says so', () => {
    const ok = { state: 'ok', path: 'ffmpeg', version: '9.1' } as const
    expect(lacksH265({ ...ok, h265: false })).toBe(true)
    expect(lacksH265({ ...ok, h265: true })).toBe(false)
    expect(lacksH265({ state: 'missing' })).toBe(false)
    expect(lacksH265(undefined)).toBe(false)
})
