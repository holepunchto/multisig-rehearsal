// Capture what real pear prints for its help and usage errors, to check the
// rehearsal against (test/fixtures/pear-<version>-help.json).
//
//   git -C <pear clone> worktree add --detach <dir> v3.8.1
//   cd <dir> && npm install --ignore-scripts
//   bare scripts/capture-pear-help.js <dir> test/fixtures/pear-3.8.1-help.json
//
// Check that <dir>/node_modules holds the versions that pear tag locks
// (package-lock.json), pear-install and pear-build above all: their
// package.json "command" is part of pear's help.
//
// It runs pear's own cmd/index.js with a stub sidecar, so nothing touches the
// network or the pear install on this machine. Only command lines that print
// help or a usage error are run: none of them reach a runner.

const [root, out] = Bare.argv.slice(2)
if (!root || !out) {
  console.error('usage: bare scripts/capture-pear-help.js <pear checkout> <out.json>')
  Bare.exit(1)
}
const fs = require(root + '/node_modules/bare-fs')
require(root + '/constants.js').init('production', false, null)
const run = require(root + '/cmd/index.js')

const ipc = {
  ready: () => Promise.resolve(),
  close() {},
  versions: () => Promise.resolve({}),
  relay: () => Promise.resolve()
}

const TOP =
  'touch seed stage build provision multisig info dump install data changelog sidecar identity blind-peer gc cores blind-relay versions'.split(
    ' '
  )
const LINES = [
  [],
  ['help'],
  ...[...TOP, 'make', 'help'].map((c) => ['help', c]),
  ...TOP.map((c) => [c, '--help']),
  ...'keys link request sign verify commit'.split(' ').map((c) => ['multisig', c, '--help']),
  ...'get paths list add remove'.split(' ').map((c) => ['multisig', 'keys', c, '--help']),
  ['seed', '--nope'],
  ['multisig', 'request'],
  ['stage'],
  ['dump', 'pear://x'],
  ['nope'],
  ['seed', '--json', '--nope']
]

async function main() {
  const results = {}
  for (const argv of LINES) {
    const lines = []
    const log = console.log
    const error = console.error
    const exit = Bare.exit
    console.log = (...a) => lines.push(a.join(' '))
    console.error = (...a) => lines.push('[err] ' + a.join(' '))
    Bare.exit = (c) => lines.push('[exit ' + c + ']')
    Bare.exitCode = 0
    try {
      const program = await run(ipc, argv.slice())
      if (program && program.running) await program.running.catch(() => {})
    } catch (err) {
      lines.push('[threw] ' + err.message)
    } finally {
      console.log = log
      console.error = error
      Bare.exit = exit
    }
    results[argv.join(' ')] = { out: lines.join('\n'), code: Bare.exitCode }
  }
  Bare.exitCode = 0
  fs.writeFileSync(out, JSON.stringify(results, null, 2) + '\n')
  console.log(Object.keys(results).length + ' command lines captured')
}

main()
