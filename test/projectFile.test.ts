import { describe, expect, test } from 'vitest'
import { privacyState, withFinds } from '../src/core/privacy'
import { defaultProject, readProject } from '../src/core/types'

const read = (change: object) => {
    let lost = 0
    const project = readProject(JSON.stringify({ ...defaultProject(), videoFiles: ['a.mp4'], ...change }), n => { lost = n })
    return { project: project!, lost }
}
const find = { id: 'f', file: 'a', kind: 'face', path: [[1, 0.5, 0.5, 0.1], [2, 0.5, 0.5, 0.1]] }
const searched = { file: 'a', from: 0, to: 10, model: '1' }
const video = { id: 'v', name: 'V', t0: 1, t1: 9, enabled: true, country: 'DE', description: '', previewT: 2, parts: [] }
const full = {
    gpxFile: 'a.gpx', candidates: [{ ...video, parts: [{ id: 'p', name: 'P', t0: 1, t1: 2 }], localized: { title: { lang: 'de', all: { de: 'V' } } } }], cuts: [{ id: 'c', t0: 1, t1: 2, source: 'stop', enabled: true }], markers: { a: true },
    corrections: [{ id: 'm', kind: 'move', t: 1, radius: 2, east: 3, north: 4 }, { id: 'l', kind: 'ele-limit', t0: 1, t1: 2, max: 9 },
        { id: 'r', kind: 'road', t0: 1, t1: 2, parts: [{ line: [[1, 2], [3, 4]], at: [[1, 0]] }], choices: [{ id: 'x', t: 1, lat: 2, lng: 3 }], uncertain: [{ t0: 1, t1: 2, t: 1, other: [1, 2], away: 5, line: [[1, 2]] }], missing: 0 }],
    decisions: [{ id: 'd', t0: 1, t1: 2, kind: 'speed', value: 3, solutions: ['cut'], created: ['c'] }], infoTexts: [{ id: 'i', t: 1, text: { en: 'Hi' }, rights: { video: 'v', start: true } }], rights: { holder: 'Me', licence: 'custom', custom: { name: 'X' } },
    created: { v: 2026 }, textLanguages: ['de'], privacy: { blur: true, finds: [find], searched: [searched] }, exports: { v: { dir: '/a', base: 'b', key: 'k', frames: [1], size: 2 } },
    imported: { name: 'n', points: [{ t: 0, lat: 1, lng: 2 }, { t: 1, lat: 1, lng: 2, ele: 3 }], chunks: [{ at: 0, duration: 1, t0: 0 }], program: { fps: 25, mappings: [{ frame: 0, dpf: 1 }], altitudes: [[0, 1]] } }
}

describe('a project file that was edited', () => {
    test('nothing is changed if all is well, also what a newer version has added', () => {
        const { project, lost } = read({ ...full, future: { a: 1 } })
        expect(project).toEqual({ ...defaultProject(), videoFiles: ['a.mp4'], ...full, future: { a: 1 } })
        expect(lost).toBe(0)
    })
    test.each([[{ blur: true, find: [], searched: [], unfinished: true }], [{ blur: true }], [{}], [{ finds: null, searched: 'x' }]])('faces can be searched with %j', privacy => {
        const { project } = read({ privacy }), res = withFinds(project.privacy!, searched, [find as never])
        expect(res).toMatchObject({ blur: true, finds: [{ id: 'f' }], searched: [searched] })
    })
    test('if a find is lost, it has to be searched again', () => {
        const missing = (privacy: object) => privacyState(read({ privacy: { blur: true, searched: [searched], ...privacy } }).project.privacy, [{ file: 'a', from: 0, to: 10 }]).missing
        expect(missing({ finds: [find] })).toBe(0)
        expect(missing({ finds: [] })).toBe(0)
        expect(missing({ find: [find] })).toBe(10)
        expect(missing({ finds: [find, { ...find, id: 'g', path: [] }] })).toBe(10)
    })
    test('only the wrong entry is left out, and it is counted', () => {
        const { project, lost } = read({ candidates: [video, { ...video, id: 'w', t1: 'later' }, video, null, { id: 'x', t0: 1, t1: 5 }], cuts: [{ id: 'c', t0: 5, t1: 1 }], corrections: [{ id: 'k', kind: 'toString', t0: 1, t1: 2 }], markers: { a: 'yes', b: false } })
        expect(project.candidates).toEqual([video, { id: 'x', t0: 1, t1: 5, previewT: 1, name: '', country: '', description: '', parts: [], enabled: true }])
        expect([project.cuts, project.corrections, project.markers]).toEqual([[], [], { b: false }])
        expect(lost).toBe(6)
    })
    test('every value can be of any kind', () => {
        for (const wrong of [null, 0, 'x', true, [], {}, [null], [{}], { a: null }]) for (const key of Object.keys({ ...defaultProject(), ...full })) {
            if (key === 'version' || key === 'videoFiles' || key === 'imported') continue
            const { project } = read({ [key]: wrong }), base = defaultProject()
            expect(project, key).toBeDefined()
            for (const k of Object.keys(base) as (keyof typeof base)[]) expect(Array.isArray(project[k]), k).toBe(Array.isArray(base[k]))
            expect(project.sync.references).toBeInstanceOf(Array)
            expect(project.track.gpsNoise).toBeTypeOf('number')
            if (project.privacy) expect([project.privacy.finds, project.privacy.searched].every(Array.isArray)).toBe(true)
        }
    })
    test('what is no project is refused without a crash', () => {
        for (const json of ['', '{', 'null', '[]', '5', '{"version":2}', '{"version":2,"videoFiles":"a"}']) expect(readProject(json)).toBeUndefined()
        expect(read({ imported: { name: 'n' } }).project).toBeUndefined()
        expect(readProject('{"version":1,"videoFiles":[],"segments":[null,{"id":1}],"licence":{"enabled":true,"text":5}}')!.candidates).toEqual([])
    })
})
