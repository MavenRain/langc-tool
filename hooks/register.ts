import type { EngineInterface, Register, ToolCallInput, ToolCallResult } from 'claude-code'

const RUNNER = ['/Users/oobi/.local/bin/langc', 'run', '/Users/oobi/Documents/langc-tool/runner.lang', 'main']

const program = { type: 'string', description: 'Absolute path of the Errand program.' }

/** Serves both tools with one sandboxed process. All the logic is in runner.lang. */
const serve = async ($: EngineInterface, e: ToolCallInput): Promise<ToolCallResult> => {
  // The engine spreads the model's input beside its own four keys.
  const { tool, tool_use_id: _id, agentId: _agent, requestMeta: _meta, ...input } = e
  const request = JSON.stringify({ tool: tool.replace('mcp__langc__', ''), input })
  const out = { stdout: '', stderr: '' }

  try {
    // The only spawn. If the sandbox is off it rejects: never retry, never drop `sandbox`.
    const child = $.process.spawn({ argv: RUNNER, input: request, sandbox: true })
    for await (const { stream, text } of child) out[stream] += text
    const { code, signal } = await child.result
    const end = signal === null ? `exited with code ${code}` : `was stopped by ${signal}`

    return code === 0
      ? { result: out.stdout }
      : { deny: code === 2 && out.stdout !== '' ? out.stdout : `The langc runner ${end}.\n${out.stderr.slice(-2000)}` }
  } catch (error) {
    // The runner writes only when it ends, so a failed start and a run that was cut off look the same here.
    const why = error instanceof Error ? error.message : String(error)

    return {
      deny: `The langc runner did not start, or it was cut off part way. If the program had started, it may still be running: ${why}`,
    }
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.tool.register({
      name: 'check',
      description: 'Check an Errand program and get the JSON report. Use this instead of Bash for langc check.',
      inputSchema: { type: 'object', properties: { program }, required: ['program'], additionalProperties: false },
      isDeferred: false,
      isReadOnly: true,
    })
    await $.tool.register({
      name: 'run',
      description:
        'Run an Errand program in the sandbox and get its exit code, stdout and stderr. Use this instead of Bash for langc run.',
      inputSchema: {
        type: 'object',
        properties: {
          program,
          entry: { type: 'string', description: 'Entry to run. Default: main.' },
          args: { type: 'array', items: { type: 'string' }, description: 'Arguments for the entry. Default: none.' },
          stdin: { type: 'string', description: 'Text for standard input. Default: empty.' },
          timeout_seconds: { type: 'integer', minimum: 1, maximum: 600, description: 'Time limit. Default: 120.' },
        },
        required: ['program'],
        additionalProperties: false,
      },
      isDeferred: false,
      runsCode: true,
    })

    return next(e)
  })

  on('tool.run', { tool: 'mcp__langc__check' }, serve)
  on('tool.run', { tool: 'mcp__langc__run' }, serve)
}
