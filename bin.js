#!/usr/bin/env bare
const { command, flag, summary, description } = require('paparam')
const { run } = require('.')
const pkg = require('./package.json')

const cmd = command(
  'multisig-rehearsal',
  summary('Rehearse taking a Pear app to multisig, in a simulated terminal'),
  description(
    "Pear's real commands, arguments and messages, on a made-up network.\nNothing is staged, seeded or signed. Your place is kept between runs."
  ),
  flag(
    '--fresh',
    'Start from the beginning: drops the saved rehearsal and its journal (`report` first to keep it)'
  ),
  flag(
    '--state <file>',
    'Keep the rehearsal in this file instead of ~/.multisig-rehearsal/state.json'
  ),
  flag('--no-save', 'Keep nothing between runs'),
  flag('--version|-v', 'Print the version'),
  async (cmd) => {
    if (cmd.flags.version) return console.log(pkg.version)
    try {
      await run({
        fresh: !!cmd.flags.fresh,
        state: cmd.flags.state,
        keep: cmd.flags.save !== false
      })
    } catch (err) {
      console.error(err.message)
      Bare.exitCode = 1
    }
  }
)

cmd.parse(Bare.argv.slice(2))
