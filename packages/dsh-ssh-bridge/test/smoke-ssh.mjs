/**
 * Live smoke test for the SSH transport: runs the argv this bridge builds
 * against a real sshd. Skipped unless DSH_SSH_TEST_HOST is reachable.
 *
 *   node test/smoke-ssh.mjs [host]
 *
 * On the Linux dev host the program is swapped for Windows OpenSSH so the
 * `%USERPROFILE%\.ssh\config` alias resolves exactly as it will for the DSH
 * host (the bridge itself always runs on Windows).
 */

import { spawn } from 'node:child_process'
import { buildOneShotArgv, buildShellArgv } from '../src/ssh.js'

const HOST = process.argv[2] ?? process.env.DSH_SSH_TEST_HOST ?? 'wsl-openEuler'
const PROGRAM = process.platform === 'win32' ? 'ssh' : '/mnt/c/Windows/System32/OpenSSH/ssh.exe'

function run(argv, input, timeoutMs = 20_000) {
  return new Promise((resolve, reject) => {
    const [program, ...rest] = argv
    const child = spawn(process.platform === 'win32' ? program : PROGRAM, rest, { windowsHide: true })
    let stdout = ''
    let stderr = ''
    const timer = setTimeout(() => { child.kill(); reject(new Error('timeout')) }, timeoutMs)
    child.stdout.on('data', (chunk) => { stdout += chunk })
    child.stderr.on('data', (chunk) => { stderr += chunk })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }) })
    if (input !== undefined) child.stdin.end(input)
    else child.stdin.end()
  })
}

const oneShot = await run(buildOneShotArgv({
  endpoint: { host: HOST },
  workdir: '/home/long2015',
  command: 'echo ONE_SHOT_OK; pwd; uname -s',
}))
console.log('one-shot exit:', oneShot.code)
console.log(oneShot.stdout.trim())
if (oneShot.stderr.trim() !== '') console.log('stderr:', oneShot.stderr.trim())

const shell = await run(buildShellArgv({ host: HOST }), "pwd\necho PERSISTENT_OK\nexit\n")
console.log('persistent exit:', shell.code)
console.log(shell.stdout.trim())

const ok = oneShot.code === 0 && oneShot.stdout.includes('ONE_SHOT_OK')
  && shell.code === 0 && shell.stdout.includes('PERSISTENT_OK')
console.log(ok ? 'SMOKE PASS' : 'SMOKE FAIL')
process.exit(ok ? 0 : 1)
