// Starts the next beta release: `npm run beta-release`, or `npm run beta-release -- 0.5.0` for the first beta of another version.
// The workflow builds what is on main and creates a draft. Only the maintainer can start it, the workflow checks this too.
import { spawnSync } from 'node:child_process'
import { createInterface } from 'node:readline/promises'

const MAINTAINER = 'gdoumen', REPO = 'incyclist/video-studio'
const stop = message => { console.error(message); process.exit(1) }

// a person has to confirm it, not a script or an agent
if (!process.stdin.isTTY) stop('Please start this in a terminal.')

const gh = (args, env = process.env) => {
    const { status, stdout, stderr, error } = spawnSync('gh', args, { encoding: 'utf8', env })
    if (error) stop('The GitHub CLI (gh) is missing: https://cli.github.com')
    if (status !== 0) stop(stderr.trim())
    return stdout.trim()
}
// also if another account is the active one
const env = { ...process.env, GH_TOKEN: gh(['auth', 'token', '--hostname', 'github.com', '--user', MAINTAINER]) }
const api = (path, jq) => gh(['api', '--paginate', `repos/${REPO}/${path}`, '--jq', jq], env).split('\n').filter(Boolean)

const wanted = process.argv[2]
if (wanted && !/^\d+\.\d+\.\d+$/.test(wanted)) stop('The version has to look like 0.5.0, the number of the beta is added.')

const parse = tag => { const m = /^v(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(tag); return m && { tag, base: m.slice(1, 4).join('.'), order: [...m.slice(1, 4).map(Number), m[4] ? Number(m[4]) : Infinity] } }
const versions = api('tags?per_page=100', '.[].name').map(parse).filter(Boolean)
    .sort((a, b) => { const i = a.order.findIndex((n, i) => n !== b.order[i]); return i < 0 ? 0 : a.order[i] - b.order[i] })
const last = versions.at(-1)
if (!last) stop('There is no version yet.')
const [major, minor, , beta] = last.order
const base = wanted ?? (beta === Infinity ? `${major}.${minor + 1}.0` : last.base)
if (versions.some(v => v.tag === `v${base}`)) stop(`${base} has been released already.`)
const version = `${base}-beta.${Math.max(0, ...versions.filter(v => v.base === base).map(v => v.order[3])) + 1}`

const changes = api(`compare/${last.tag}...main?per_page=100`, '.commits[].commit.message | split("\\n")[0] | select(startswith("Merge ") | not)')
if (!changes.length) stop(`Nothing new on main since ${last.tag}.`)
console.log(`New on main since ${last.tag}:\n${changes.map(c => `  ${c}`).join('\n')}\n`)

const terminal = createInterface({ input: process.stdin, output: process.stdout })
const answer = await terminal.question(`Build ${version} for Windows, Mac and Linux (unsigned)? [y/N] `)
terminal.close()
if (!/^y(es)?$/i.test(answer.trim())) stop('Cancelled.')

gh(['workflow', 'run', 'release.yml', '--repo', REPO, '--ref', 'main', '-f', `beta=${version}`], env)
console.log(`Started. It takes about 15 minutes: https://github.com/${REPO}/actions/workflows/release.yml\nThe draft then appears here: https://github.com/${REPO}/releases`)
