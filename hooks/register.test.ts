import type { On, ProcessSpawnChunk, ProcessSpawnRequest, ProcessSpawnResult, ToolSpec } from 'claude-code'
import { expect, test } from 'claude-code/testing'

const ARGV = ['/Users/oobi/.local/bin/langc', 'run', '/Users/oobi/Documents/langc-tool/runner.lang', 'main']

const CHECK = { tool: 'mcp__langc__check', tool_use_id: 'toolu_check', program: '/p/a.lang' } as const
const RUN = { tool: 'mcp__langc__run', tool_use_id: 'toolu_run', program: '/p/a.lang' } as const

/** Stands in for the engine's spawn: records each request and plays one child. */
const playChild = (on: On, pieces: readonly ProcessSpawnChunk[], end: ProcessSpawnResult): ProcessSpawnRequest[] => {
  const requests: ProcessSpawnRequest[] = []

  on('process.spawn', async function* (_, e) {
    requests.push(e)
    yield* pieces

    return { value: end }
  })

  return requests
}

test('registers check and run, visible without ToolSearch', async ($, on) => {
  const specs: ToolSpec[] = []
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('tool.register', (_, e) => {
    specs.push(e)

    return { value: { tool: `mcp__langc__${e.name}` } }
  })

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })

  expect(specs.map(({ name, isDeferred, isReadOnly, runsCode }) => ({ name, isDeferred, isReadOnly, runsCode }))).toEqual([
    { name: 'check', isDeferred: false, isReadOnly: true, runsCode: undefined },
    { name: 'run', isDeferred: false, isReadOnly: undefined, runsCode: true },
  ])
  expect(specs.filter(({ description }) => /instead of Bash for langc/.test(description))).toHaveLength(2)
  expect(specs.map(({ inputSchema }) => Object.keys(inputSchema?.properties ?? {}))).toEqual([
    ['program'],
    ['program', 'entry', 'args', 'stdin', 'timeout_seconds'],
  ])
})

test('run starts the runner once, in the sandbox, with the input unchanged', async ($, on) => {
  const requests = playChild(on, [], { code: 0, signal: null })
  const input = {
    program: '/p/a b.lang',
    entry: '--help',
    args: ['', '--json', '$(id); "q" \\ \n', 'na\u00efve \u{1F600}'],
    stdin: 'line 1\nline 2\u0000',
    timeout_seconds: 9999,
    cwd: '/not/an/option',
  }

  await $.tool.run({ tool: 'mcp__langc__run', tool_use_id: 'toolu_1', agentId: 'agent_1', ...input })

  // The whole request: no cwd and no env, so both are the engine's defaults.
  expect(requests).toEqual([{ argv: ARGV, input: JSON.stringify({ tool: 'run', input }), sandbox: true }])
})

test('check starts the same runner, named check', async ($, on) => {
  const requests = playChild(on, [], { code: 0, signal: null })

  await $.tool.run(CHECK)

  expect(requests).toEqual([
    { argv: ARGV, input: '{"tool":"check","input":{"program":"/p/a.lang"}}', sandbox: true },
  ])
})

test('exit 0 gives the whole of stdout as the result', async ($, on) => {
  playChild(
    on,
    [
      { stream: 'stdout', text: 'exit 3\n--- std' },
      { stream: 'stderr', text: 'not shown' },
      { stream: 'stdout', text: 'out\nhello\n' },
    ],
    { code: 0, signal: null },
  )

  const ran = await $.tool.run(RUN)

  expect(ran.deny).toBeUndefined()
  expect(ran.result).toBe('exit 3\n--- stdout\nhello\n')
})

test('exit 2 gives stdout as an error', async ($, on) => {
  playChild(on, [{ stream: 'stdout', text: 'refused: program must be absolute\n' }], { code: 2, signal: null })

  expect((await $.tool.run(RUN)).deny).toBe('refused: program must be absolute\n')
})

test('exit 2 with no stdout is not an empty error', async ($, on) => {
  playChild(on, [{ stream: 'stderr', text: 'langc: IO: runner.lang' }], { code: 2, signal: null })

  expect((await $.tool.run(RUN)).deny).toBe('The langc runner exited with code 2.\nlangc: IO: runner.lang')
})

test('another code gives the code and the last 2000 characters of stderr', async ($, on) => {
  playChild(
    on,
    [
      { stream: 'stdout', text: 'not shown' },
      { stream: 'stderr', text: 'x'.repeat(3000) },
      { stream: 'stderr', text: 'langc: RUN_FUEL' },
    ],
    { code: 125, signal: null },
  )

  expect((await $.tool.run(RUN)).deny).toBe(
    `The langc runner exited with code 125.\n${'x'.repeat(1985)}langc: RUN_FUEL`,
  )
})

test('a signal gives its name', async ($, on) => {
  playChild(on, [{ stream: 'stderr', text: 'last words' }], { code: null, signal: 'SIGKILL' })

  expect((await $.tool.run(RUN)).deny).toBe('The langc runner was stopped by SIGKILL.\nlast words')
})

test('a rejected spawn is an error, and nothing is started again', async ($, on) => {
  const requests: ProcessSpawnRequest[] = []
  // The kit has no engine beneath this hook. Record its rejection without depending on the kit's wording.
  let reason = ''
  on('process.spawn', async function* (_, e, next) {
    requests.push(e)
    try {
      return yield* next(e)
    } catch (error) {
      if (error instanceof Error) reason = error.message
      throw error
    }
  })

  const { deny } = await $.tool.run(RUN)
  expect(reason).toMatch(/^\S/)
  expect(deny).toBe(
    `The langc runner did not start, or it was cut off part way. If the program had started, it may still be running: ${reason}`,
  )
  expect(requests.map(({ sandbox }) => sandbox)).toEqual([true])
})
