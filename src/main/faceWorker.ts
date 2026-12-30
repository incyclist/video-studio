/** Runs in a process of its own: the models need all the computing time they can get, and a crash of them must not end the app. */
import os from 'node:os'
import { measure, type MeasureTask, search, type SearchReply, type SearchTask } from './faceModels'

const send = (reply: SearchReply) => process.send?.(reply)
process.once('message', (task: SearchTask | MeasureTask) => {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* not allowed: does not matter */ }
    const result = 'measure' in task ? measure(task.addon).then(rate => send({ type: 'measured', rate })) : search(task, at => send({ type: 'progress', at })).then(heads => send({ type: 'done', heads }))
    result.catch(err => send({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
})
// the app has ended
process.on('disconnect', () => process.exit())
