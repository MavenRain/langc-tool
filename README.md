# langc-tool

A Claude Code plugin with two tools, so that Claude can check and run Errand programs without the Bash tool.

- `mcp__langc__check { program }` runs `langc check --json PROGRAM`. Example: `{"program": "/p/a.lang"}`
- `mcp__langc__run { program, entry?, args?, stdin?, timeout_seconds? }` runs `langc run PROGRAM ENTRY ARGS...`. Example: `{"program": "/p/a.lang", "entry": "main", "args": ["x y"], "timeout_seconds": 30}`

`hooks/register.ts` (the loader) registers the tools and starts one sandboxed process. All other logic is in `runner.lang`.

## Install: read this first

The loader holds the only `sandbox: true`. A person or a script that can edit the loader can remove it, and the next load then runs programs on the host with no sandbox. Sandboxed commands can write in this folder. Thus:

- Install the loader as real files, in a folder below `~/.claude` that sandboxed commands cannot write.
- Do not install it as a link to this folder.
- Do not use `--plugin-dir` on this folder for daily work.
- After each change here, read the diff of the loader before you copy it again.

`runner.lang` and `langc` stay in folders that a sandboxed script can write. That is accepted, because they run only in the sandbox.

If the sandbox is off or not available, the tools give an error and start nothing.

## The result

Line 1 is the status: `exit N`, `stopped: time limit of N s`, `stopped by signal N`, `stopped: more than N bytes of output`, `not started: REASON` or `refused: REASON`. Then come `--- stdout` and `--- stderr`, each only if it is not empty.

If the runner itself fails, the result is an error with one of these texts:

- `The langc runner exited with code N.` or `The langc runner was stopped by SIGNAL.` The last 2,000 characters of its stderr come after this line.
- `The langc runner did not start, or it was cut off part way. If the program had started, it may still be running: REASON`

## Processes that go on

- After a time limit, a signal or too much output, the program is stopped, but processes that it started can go on and can change files. The result says so in line 2. The runner cannot stop them, because `langc` gives each process a group of its own.
- After a cancel, the same is true. In a live test, Esc stopped the program. If the runner gets SIGKILL, the program itself also goes on. We do not know which signal Claude Code sends.

## Limits

- `timeout_seconds`: 1 to 600, default 120. `check` has a fixed limit of 60 s.
- Shown: 10,000 bytes of stdout and 4,000 bytes of stderr. A longer stream shows its two ends.
- Over 4 MiB of stdout or 1 MiB of stderr, the program is stopped and no output is shown. The status gives the smaller limit and does not name the stream.
- A request has at most 1 MiB. A command has at most 65,536 bytes.

## Checks

- `langc run /Users/oobi/Documents/langc-tool/gate.lang main` runs every check. It exits 0 only if all of them pass.
- `langc run /Users/oobi/Documents/langc-tool/try.lang main JSON` sends one request to the runner, as the loader does.
- `langc run /Users/oobi/Documents/langc-tool/probe.lang main` shows the working directory, the names of the environment variables and some folders that the process can write. Run it through Bash and through the tool, and compare. It does not test the network.

Tried by hand in a live session on 2026-12-25: a check that passes, a check that is refused, a run, a run of a refused program (exit 126), and `probe.lang` through Bash and through the tool. The working directory and the folders were the same. `TMPDIR` was the same too, but its value was compared by hand, because `probe.lang` prints only the names of the variables. The runner adds about 0.1 s to a call.

A cancel was also tried by hand on 2026-12-25, one time: Esc during a run of a program that adds 5 bytes to a file about once a second, up to 150 bytes. The file stopped at 100 bytes and had the same size 4 s later, so the program had stopped. The plugin test kit gives no abort to a hook on `process.spawn`, so no test here can show a cancel.

Not tested: a cancel in a subagent, and a cancel of a program that has started other processes.

## License

MIT OR Apache-2.0.
