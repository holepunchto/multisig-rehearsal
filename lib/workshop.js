const { World, CWD } = require('./world')
const { steps, facts, slips, freshWorld } = require('./course')
const { programs, KNOWS } = require('./programs')
const { values, files } = require('./complete')
const { Editor } = require('./editor')
const { table } = require('./links')
const define = require('./pear/definition')

// The multisig rehearsal, as a bare-rehearsal workshop. Everything that is
// about pear and multisig is in this folder; the screen, the shell, the course
// engine and the test kit are bare-rehearsal's.

module.exports = {
  id: 'multisig-rehearsal',
  title: 'multisig rehearsal',
  claim: 'simulated: nothing here touches the network',
  tool: 'pear',
  toolVersion: define.VERSION,
  // so a learner's report says which version of this workshop it was made on
  source: { dir: __dirname + '/..', package: require('../package.json') },
  prompt: 'pear-pal $ ',
  cwd: CWD,

  welcome: (t) => [
    t.bold('This is a rehearsal.'),
    `The terminal below is not a real one. It knows pear ${define.VERSION} by its own command`,
    'definitions, so arguments, flags, help and refusals are the real ones, and it',
    'fakes what they would do. Nothing is staged, seeded or signed anywhere.',
    '',
    'Type each command as you would for real. Tab completes links and other long',
    'values. ' +
      t.bold('hint') +
      ' helps with the step in hand, ' +
      t.bold('help') +
      ' lists what this terminal knows.',
    ''
  ],

  createWorld: (state) => new World(state),
  // The world as it may go in a learner's report: a key's password check is
  // a digest of their password, so it stays out (a replay cannot sign with
  // keys made before the report began).
  shareState: (state) => {
    for (const key of Object.values(state.keys || {})) key.check = null
    return state
  },
  freshWorld,
  facts,
  steps,
  slips,

  programs,
  commands: ['pear', 'npm', 'cat', 'ls', 'nano', 'jq', 'echo', 'clear'],
  knows: KNOWS,
  env: (world) => {
    const env = {}
    world.state.peers.forEach((peer, i) => (env['SEEDER_' + (i + 1)] = peer.key))
    return env
  },
  values,
  files,
  fallback: ['link', 'verlink'],
  editors: {
    'pear.json': {
      open: (world) => new Editor(world),
      save: (world, value) => world.setConfig(value),
      // What a headless walk saves: every key on this machine, quorum of two.
      auto: (world) => ({
        multisig: {
          publicKeys: Object.values(world.state.keys).map((k) => k.publicKey),
          namespace: world.state.pkg.name,
          quorum: 2
        }
      })
    },
    'package.json':
      'Change package.json with npm here: npm pkg set upgrade=<link>, npm version minor'
  },

  side: {
    word: 'links',
    help: "every link, what is on it, who holds it, and the user's copy",
    rows: table,
    show: (world) => world.links().length > 0
  },

  help: [
    `pear help, pear <command> --help: pear's own help, from pear ${define.VERSION}'s definitions`
  ],
  drillHelp: 'the whole migration from nothing, without hints',
  finish: {
    headline: 'That is the whole migration, from memory.',
    after: [
      '  \x1b[1mWhat is different for real\x1b[22m',
      "  · The seeders are other machines, always on, and not the signers'. You start",
      '    pear seed on them and leave it running.',
      '  · The signers are other people. The request goes out and the responses come',
      '    back over whatever you talk on; each signs on their own machine.',
      '  · Requests and responses are several times longer than the ones shown here.',
      '  · Waiting is real: syncing, and a commit that sits until seeders have it.',
      "  · pear.json's keys, their order, the namespace and the quorum are for good."
    ]
  }
}
