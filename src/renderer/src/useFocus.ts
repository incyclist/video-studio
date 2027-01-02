import { useLayoutEffect, useRef } from 'react'

/** Puts the cursor into a field that the user has just opened. Later changes of `wanted` do not move it */
export const useFocus = <T extends HTMLElement>(wanted = true) => {
    const field = useRef<T>(null)
    useLayoutEffect(() => { if (wanted) field.current?.focus() }, [])
    return field
}
