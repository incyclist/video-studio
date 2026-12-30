/** Runs in a process of its own: the search needs all the computing time they can get, and a crash of them must not end the app. */
import os from 'node:os'
import { followBox, type FollowTask } from './followBox'
import { measure, type MeasureTask, search, type SearchReply, type SearchTask } from './faceModels'

const send = (reply: SearchReply) => process.send?.(reply)
process.once('message', (task: SearchTask | MeasureTask | FollowTask) => {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* not allowed: does not matter */ }
    const result = 'measure' in task ? measure(task).then(rate => send({ type: 'measured', rate })) : 'follow' in task ? followBox(task, at => send({ type: 'progress', at })).then(followed => send({ type: 'followed', followed })) : search(task, at => send({ type: 'progress', at })).then(heads => send({ type: 'done', heads }))
    result.catch(err => send({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
})
// the app has ended
process.on('disconnect', () => process.exit())
