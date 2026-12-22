const { cli, note } = require('bare-rehearsal')
const define = require('./pear/definition')
const { runners, usage } = require('./pear/run')
const { values } = require('./complete')

// The commands this terminal has besides the built-in ones (cat, ls, jq, …).
//
// `pear` runs through pear's own command definitions, so its arguments, flags,
// help and usage errors are the real ones, with runners that act on the
// simulated world. `npm` knows the two things the migration uses it for.

const KNOWS =
  'pear · npm pkg set / npm version · cat · ls · jq · echo · nano pear.json · NAME=$(...) · > file'

const pear = cli(
  ({ world, io, print, exit }) => define({ commands: runners(world, io), usage, exit, print }),
  {
    // What tab offers for each of pear's arguments and flag values.
    kinds: {
      args: {
        link: 'link',
        targetLink: 'link',
        sourceLink: 'verlink',
        verlink: 'verlink',
        sourceVerlink: 'verlink',
        productionVerlink: 'verlink',
        request: 'request',
        dir: 'dir',
        name: 'key',
        command: 'command'
      },
      flags: { path: 'dir', untilSync: 'seeder', config: 'file' },
      rest: 'response'
    }
  }
)

const EUSAGE = 'npm error code EUSAGE\nnpm error npm pkg set expects a key=value pair of args.'

function npm(args, io, shell) {
  const world = shell.world
  const words = args.filter((a) => !a.startsWith('-'))
  const [cmd, sub, ...rest] = words
  if (cmd === 'pkg' && sub === 'set') {
    if (rest.length === 0) {
      io.err(EUSAGE)
      return 1
    }
    for (const pair of rest) {
      const at = pair.indexOf('=')
      if (at < 1) {
        io.err(EUSAGE)
        return 1
      }
      world.setPkg(pair.slice(0, at), pair.slice(at + 1))
    }
    return 0
  }
  if (cmd === 'pkg' && sub === 'get') {
    for (const field of rest) io.out(JSON.stringify(world.state.pkg[field] ?? {}))
    return 0
  }
  if (cmd === 'version') {
    if (!sub) {
      io.out(JSON.stringify({ [world.state.pkg.name]: world.state.pkg.version }, null, 2))
      return 0
    }
    try {
      io.out('v' + world.bump(sub))
    } catch (err) {
      io.err('npm error ' + err.message)
      return 1
    }
    return 0
  }
  if (cmd === 'install' || cmd === 'i' || cmd === 'ci') {
    io.out('\nup to date, audited 141 packages in 412ms')
    return 0
  }
  io.err(
    note(
      'Of npm, this terminal knows: npm pkg set <key>=<value>, npm pkg get <key>, npm version <patch|minor|major>'
    )
  )
  return 1
}

npm.complete = (tokens, prefix, { world, joined }) => {
  if (tokens.length === 0) return [{ value: 'pkg' }, { value: 'version' }]
  if (tokens[0] === 'version') {
    return ['patch', 'minor', 'major'].map((value) => ({ value }))
  }
  if (tokens[0] === 'pkg' && tokens.length === 1) return [{ value: 'set' }, { value: 'get' }]
  if (tokens[0] === 'pkg' && tokens[1] === 'get') {
    return [{ value: 'upgrade' }, { value: 'version' }]
  }
  if (tokens[0] === 'pkg' && tokens[1] === 'set') {
    if (joined) return values(world, 'link')
    return [{ value: 'upgrade=', open: true, note: 'the link a build looks for updates on' }]
  }
  return []
}

module.exports = { programs: { pear, npm }, KNOWS }
