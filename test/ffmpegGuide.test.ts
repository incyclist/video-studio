import { expect, test } from 'vitest'
import { lacks, problemOf, providerFor } from '../src/core/ffmpegGuide'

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

test('a codec is only missing if a working ffmpeg says so', () => {
    const ok = { state: 'ok', path: 'ffmpeg', version: '9.1', h265: true, av1: false } as const
    expect((['h264', 'h265', 'av1'] as const).map(c => lacks(ok, c))).toEqual([false, false, true])
    expect(lacks({ ...ok, h265: false }, 'h265')).toBe(true)
    expect(lacks({ state: 'missing' }, 'av1')).toBe(false)
    expect(lacks(undefined, 'av1')).toBe(false)
})
