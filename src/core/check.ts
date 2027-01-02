/**
 * Checks for content of files. Users can edit every file, so nothing in it is certain.
 * A check returns the value, or undefined if it cannot be used. `lost` is called for everything that is left out.
 */
export type Check<T> = (value: unknown, lost: () => void) => T | undefined

/** JSON writes numbers like Infinity as null, so this is the same as a missing value */
const isMissing = (value: unknown) => value === undefined || value === null
export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

export const text: Check<string> = v => typeof v === 'string' ? v : undefined
export const flag: Check<boolean> = v => typeof v === 'boolean' ? v : undefined
export const number = (min = -Infinity, max = Infinity): Check<number> => v => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined
export const oneOf = <T>(values: readonly T[]): Check<T> => v => values.includes(v as T) ? v as T : undefined

/** what is missing or wrong gets this value */
export const or = <T>(check: Check<T>, fallback: () => T): Check<T> => (v, lost) => {
    if (isMissing(v)) return fallback()
    const res = check(v, lost)
    if (res === undefined) lost()
    return res ?? fallback()
}

/** wrong entries are left out */
export const list = <T>(check: Check<T>): Check<T[]> => (v, lost) => Array.isArray(v) ? v.flatMap(item => {
    const res = check(item, lost)
    if (res === undefined) lost()
    return res === undefined ? [] : [res]
}) : undefined

/** one wrong entry makes all of it useless, e.g. a line */
export const every = <T>(check: Check<T>, min = 0): Check<T[]> => (v, lost) => {
    if (!Array.isArray(v) || v.length < min) return undefined
    const res = v.map(item => check(item, lost))
    return res.includes(undefined) ? undefined : res as T[]
}

export const numbers = (length: number): Check<number[]> => (v, lost) => Array.isArray(v) && v.length === length ? every(number())(v, lost) : undefined

/** any keys, wrong entries are left out */
export const record = <T>(check: Check<T>): Check<Record<string, T>> => (v, lost) => isObject(v) ? Object.fromEntries(Object.entries(v).flatMap(([key, item]) => {
    const res = check(item, lost)
    if (res === undefined) lost()
    return res === undefined ? [] : [[key, res]]
})) : undefined

type Checks = Record<string, Check<unknown>>
/** Without one of the `required` values it cannot be used, `optional` ones are left out if they are wrong. Unknown values stay: they can be of a newer version */
export const object = <T>(required: Checks, optional: Checks = {}): Check<T> => (v, lost) => {
    if (!isObject(v)) return undefined
    const res = { ...v }
    for (const [key, check] of Object.entries(required)) {
        res[key] = check(v[key], lost)
        if (res[key] === undefined) return undefined
    }
    for (const [key, check] of Object.entries(optional)) {
        if (!(key in v)) continue
        const value = isMissing(v[key]) ? undefined : check(v[key], lost)
        if (value !== undefined) { res[key] = value; continue }
        if (!isMissing(v[key])) lost()
        delete res[key]
    }
    return res as T
}

/** one more condition */
export const where = <T>(check: Check<T>, condition: (value: T) => boolean): Check<T> => (v, lost) => {
    const res = check(v, lost)
    return res !== undefined && condition(res) ? res : undefined
}

/** an entry that was copied in the file has the same id: only the first one counts */
export const unique = <T extends { id: string }>(check: Check<T[]>): Check<T[]> => (v, lost) => {
    const used = new Set<string>()
    return check(v, lost)?.filter(({ id }) => {
        if (used.has(id)) { lost(); return false }
        used.add(id)
        return true
    })
}
