/** Runs in a process of its own: the search needs all the computing time they can get, and a crash of them must not end the app. */
import os from 'node:os'
import { followBox, type FollowTask } from './followBox'
import { measure, type MeasureTask, search, type SearchReply, type SearchTask } from './faceModels'

const send = (reply: SearchReply) => process.send?.(reply)
const work = async (task: SearchTask | MeasureTask | FollowTask): Promise<SearchReply> => {
    const progress = (at: number) => send({ type: 'progress', at })
    if ('measure' in task) return { type: 'measured', rate: await measure(task) }
    if ('follow' in task) return { type: 'followed', followed: await followBox(task, progress) }
    return { type: 'done', heads: await search(task, progress) }
}
process.once('message', (task: SearchTask | MeasureTask | FollowTask) => {
    try { os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* not allowed: does not matter */ }
    work(task).then(send).catch(err => send({ type: 'error', message: err instanceof Error ? err.message : String(err) }))
})
// the app has ended
process.on('disconnect', () => process.exit())
