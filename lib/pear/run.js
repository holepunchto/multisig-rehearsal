const define = require('./definition')

// The table of runners pear's command definitions are given: one per command,
// under the names pear's own cmd/index.js uses. Each does what the real one
// does as far as a reader can tell: checks its arguments, changes the world,
// prints in pear's layout, and ends with the same "what next" hints.
//
// `io` is where a runner prints and how it waits:
//   io.out(text)            standard output (what a pipe or `>` captures)
//   io.err(text)            standard error (always the screen)
//   io.password(label)      ask for a password, typed blind
//   io.sleep(ms)            pause; rejects if ctrl+c is pressed
//   io.untilInterrupt()     wait for ctrl+c
//   io.tty                  false when output is piped or redirected

const ansi = {
  bold: (s) => `\x1B[1m${s}\x1B[22m`,
  dim: (s) => `\x1B[2m${s}\x1B[22m`,
  red: (s) => `\x1B[31m${s}\x1B[39m`,
  green: (s) => `\x1B[32m${s}\x1B[39m`,
  yellow: (s) => `\x1B[33m${s}\x1B[39m`,
  gray: (s) => `\x1B[90m${s}\x1B[39m`,
  warning: '⚠️',
  tick: '\x1B[32m✔\x1B[39m',
  cross: '\x1B[31m✖\x1B[39m',
  pear: '🍐'
}

// pear's own usage header and footer (lib/terminal.js at v3.8.1). Two changes:
// the header's second line says "(simulated)" where pear prints its upgrade
// link, and the links are plain text, not terminal hyperlinks.
const urls = 'pears.com | holepunch.to | keet.io'
const signoff = `${ansi.bold(ansi.dim('Pear'))} ~ ${ansi.dim('Welcome to the IoP')}`
const usage = {
  header: `  ${ansi.bold('Pear')} ~ ${ansi.dim('Welcome to the Internet of Peers')}\n  ${ansi.pear} ${ansi.bold(ansi.gray('v' + define.VERSION + ' (simulated)'))}\n`,
  footer: {
    overview: `  ${ansi.bold('Legend:')} [arg] = optional, <arg> = required, | = or \n  Run ${ansi.bold('pear help')} to output full help for all commands\n  For command help: ${ansi.bold('pear help [cmd]')} or ${ansi.bold('pear [cmd] -h')}\n\n${ansi.pear} \n${urls}\n${signoff}`,
    help: `${ansi.pear} \n${urls}\n${signoff}\n  `
  }
}

function runners(world, io) {
  const fail = () => {
    io.exit(1)
  }
  const json = (cmd) => !!cmd.flags.json || !!(cmd.command.parent && cmd.command.parent.flags.json)

  // One line of pear's --json output.
  const tag = (cmd, name, data) => io.out(JSON.stringify({ cmd, tag: name, data }))

  // pear's hint(): a gray title and dim `$ command` lines, on standard error.
  function hint(title, items = []) {
    let out = '\n'
    if (title) out += ansi.gray(title) + '\n'
    const labels = items.filter((item) => typeof item === 'object')
    const width = labels.reduce((max, { label = '' }) => Math.max(max, label.length), 0)
    for (const item of items) {
      if (typeof item === 'string') out += '  ' + ansi.dim('$ ' + item) + '\n'
      else {
        out +=
          '  ' +
          ansi.bold(ansi.gray(item.label.padEnd(width))) +
          '  ' +
          ansi.dim(item.description) +
          '\n'
      }
    }
    io.err(out.replace(/\n$/, ''))
  }

  // Real pear would wait on the network here. Say so, and wait for ctrl+c.
  async function wait(err) {
    io.err(ansi.dim('  loading...'))
    io.err(ansi.yellow('  (rehearsal) ') + err.message + ansi.dim('  ctrl+c to stop'))
    await io.untilInterrupt()
  }

  async function guarded(fn) {
    try {
      return await fn()
    } catch (err) {
      if (!err.waiting) throw err
      await wait(err)
      return null
    }
  }

  // ── touch ───────────────────────────────────────────────────────────────

  function touch(cmd) {
    const link = world.href(world.touch())
    if (json(cmd)) return tag('touch', 'final', { success: true, link })
    io.out(link)
    hint('Deployment operations', [
      { label: 'stage', description: 'Local/dev checks, unsigned builds, branches, throwaways' },
      { label: 'provision', description: 'Prerelease, stakeholder preview, QA, or dogfooding' },
      { label: 'multisig', description: 'Production, stakeholder multisig, machine-independent' }
    ])
    hint('Use the link above', ['pear stage --dry-run ' + link + ' <dir>'])
  }

  // ── make ────────────────────────────────────────────────────────────────

  async function make(cmd) {
    if (cmd.flags.version) return io.out('pear-make 1.1.0')
    const build = world.make({ dir: cmd.flags.path || '.', name: cmd.flags.name })
    const where =
      (build.dir === '.' ? '' : build.dir + '/') + `by-arch/${world.state.host}/app/${build.name}`
    if (json(cmd)) return tag('make', 'final', { success: true })
    io.out(`Building ${ansi.bold(build.name)} ${build.version} for ${world.state.host}`)
    await io.sleep(400)
    io.out(ansi.dim(`  upgrade: ${build.upgrade}`))
    io.out(`${ansi.tick} Build finished: ${where}`)
  }

  // ── stage ───────────────────────────────────────────────────────────────

  async function stage(cmd) {
    const dir = cmd.args.dir || '.'
    world.parse(cmd.args.link)
    if (!world.hasPackage(dir) && (cmd.flags.skipPackageJson || (io.tty && !json(cmd)))) {
      // On a terminal pear asks before staging a folder with no package.json.
      if (!cmd.flags.skipPackageJson) {
        io.out(
          `${ansi.warning} The folder does not contain a valid package.json file. To confirm type "STAGE"`
        )
        let confirmed = false
        for (let tries = 0; tries < 3 && !confirmed; tries++) {
          confirmed = (await io.ask('Stage folder without package.json? ')) === 'STAGE'
          if (!confirmed) io.out(`\n${ansi.cross} uppercase STAGE to confirm\n`)
        }
        if (!confirmed) return fail()
      }
      io.err(ansi.yellow('  (rehearsal) ') + notAPackage(dir))
      return fail()
    }
    const res = world.stage(cmd.args.link, dir, { dryRun: !!cmd.flags.dryRun })
    if (json(cmd)) {
      tag('stage', 'staging', { link: res.link, verlink: res.before, current: res.current, dir })
      if (res.dryRun) tag('stage', 'dry', {})
      else tag('stage', 'addendum', { version: res.length, link: res.link, verlink: res.after })
      return tag('stage', 'final', { success: true })
    }
    io.out(`\n${ansi.pear} Staging ${ansi.bold(res.name || dir)}\n`)
    io.out(`[  ${ansi.green(res.link)}  ]`)
    io.out(ansi.gray(ansi.dim(res.before)))
    io.out(`\nCurrent: ${ansi.green(res.current)}\n`)
    if (res.dryRun) io.out('NOTE: This is a dry run, no changes will be persisted.\n')
    await io.sleep(300)
    if (res.changes === 0) io.out(ansi.dim('  (no changes)'))
    else {
      const project = world.resolve(dir) === world.resolve('.')
      const paths = project ? ['/bin.js', '/package.json'] : ['/package.json']
      if (res.targets) paths.push(`/by-arch/${world.state.host}/app/${res.name}`)
      for (const path of paths) io.out(`${ansi.green('+')} ${path}`)
    }
    io.out('\n' + ansi.green(res.dryRun ? 'Staging dry run complete!' : 'Staging complete!') + '\n')
    if (res.dryRun) {
      hint(
        'Dry run only - nothing was persisted. Once the diff looks right, properly stage with:',
        ['pear stage ' + cmd.args.link + ' ' + dir]
      )
      return
    }
    io.out(`${ansi.dim(ansi.bold('^'))}Latest: ${ansi.green(res.length)}\n`)
    io.out(ansi.gray(ansi.dim(res.after)))
    io.out(`[  ${ansi.green(res.link)}  ]\n`)
    hint('Keep the staged version available', ['pear seed ' + res.link])
    hint('Provision for prerelease, stakeholder preview, QA, or dogfooding', [
      'pear touch',
      'pear provision --dry-run <source-verlink> <target-link> <production-verlink>'
    ])
  }

  // Why a folder with no package.json is not the one to stage.
  function notAPackage(dir) {
    const near = world.nearBuild(dir)
    const made = near && (near.build === '.' ? '. (the project folder)' : near.build)
    if (near && near.inside) {
      return `${dir} is part of the build, without the package.json pear needs beside it. Stage the folder pear make wrote to, which holds both: ${made}`
    }
    if (near) return `${dir} holds the folder pear make wrote to, ${made}. Stage that one.`
    return `Nothing in this rehearsal wrote to ${dir}, so there is nothing to stage from it. The folder pear make wrote to is the one to stage.`
  }

  // ── seed ────────────────────────────────────────────────────────────────
  // Runs until ctrl+c, or until every --until-sync peer has synced.

  async function seed(cmd) {
    const s = world.seedStart(cmd.args.link, { untilSync: cmd.flags.untilSync || null })
    const plain = cmd.flags.tty === false || json(cmd)
    const row = (label, value) =>
      io.out(
        plain ? `... ${label.toLowerCase()} ${value}` : `  ${(label + ':').padEnd(15)}${value}`
      )
    if (!json(cmd)) {
      row('Seeding', plain ? s.link : ansi.green(s.link))
      row('Verlink', s.verlink || 'loading...')
      row('App', s.app || (s.known ? '(empty)' : 'loading...'))
      row('Drive Length', s.known ? `${s.length} [100%]` : 'loading...')
      io.out('')
    }
    if (!s.known) {
      await wait(new Error('Nothing answers for that link, and this machine has no copy to serve.'))
      return
    }
    // pear's own peer lines. Real seed draws them in a live table under the
    // rows above; here they are plain lines, with the seeder's name after.
    const who = (peer) => (plain ? ' ' + peer.name : ' ' + ansi.dim(peer.name))
    await io.sleep(300)
    if (json(cmd)) tag('seed', 'announced', {})
    else {
      io.out(plain ? '^_^ announced' : `${ansi.gray('^_^')} ${ansi.bold(ansi.green('announced'))}`)
    }
    await io.sleep(300)
    for (const peer of s.peers) {
      if (json(cmd)) tag('seed', 'peer-add', peer.key)
      else if (plain) io.out(`o-o peer join ${peer.key}` + who(peer))
      else {
        io.out(`${ansi.gray('o-o')} ${ansi.green('peer join')} ${ansi.gray(peer.key)}` + who(peer))
      }
    }
    await io.sleep(600)
    world.seedSynced(s.key)
    if (s.length === 0 && !json(cmd)) {
      io.err(
        ansi.yellow('  (rehearsal) ') +
          'Nothing is on this link yet. The seeders now follow it, and take whatever lands on it.'
      )
    }
    for (const peer of s.peers) {
      if (json(cmd)) tag('seed', 'peer-sync', peer.key)
      else if (plain) io.out(`^_^ peer sync ${peer.key}` + who(peer))
      else {
        io.out(
          `${ansi.gray('^_^')} ${ansi.bold(ansi.green('peer sync'))} ${ansi.gray(peer.key)}` +
            who(peer)
        )
      }
    }
    const known = s.peers.map((p) => p.key)
    if (s.waitFor && s.waitFor.length > 0 && s.waitFor.every((key) => known.includes(key))) {
      if (!json(cmd)) io.out(ansi.dim('\n  every --until-sync peer has synced'))
      return
    }
    if (!json(cmd)) io.err(ansi.dim('\n  seeding until you stop it: ctrl+c'))
    await io.untilInterrupt()
  }

  // ── install ─────────────────────────────────────────────────────────────

  async function install(cmd) {
    const copy = await guarded(() => world.install(cmd.args.link))
    if (!copy) return
    if (json(cmd)) return tag('install', 'final', { success: true })
    await io.sleep(400)
    io.out(`  Version: ${copy.version}`)
    io.out(
      `${ansi.tick} Installed ${ansi.bold(copy.name)}` + (cmd.flags.to ? ` to ${cmd.flags.to}` : '')
    )
  }

  // ── provision ───────────────────────────────────────────────────────────

  async function provision(cmd) {
    const { sourceVerlink, targetLink, productionVerlink } = cmd.args
    const dryRun = !!cmd.flags.dryRun
    const res = await guarded(() =>
      world.provision(sourceVerlink, targetLink, productionVerlink, { dryRun })
    )
    if (!res) return
    if (json(cmd)) {
      if (!dryRun) {
        tag('provision', 'final', {
          success: true,
          target: { link: res.link, verlink: res.verlink, hashlink: res.hashlink }
        })
      } else tag('provision', 'final', { success: true })
      return
    }
    if (res.synced > 0) {
      io.out('Syncing existing metadata, please wait...')
      io.out(`Synced metadata blocks ${res.productionLength} / ${res.productionLength}`)
      io.out('\n' + ansi.green('Completed metadata sync'))
    }
    io.out('Checking diff\n')
    await io.sleep(300)
    io.out(ansi.green('Diffing complete'))
    io.out('Total changes: ' + ansi.green(res.changes))
    io.out('Package version: ' + ansi.green(res.version) + '\n')
    if (dryRun) {
      io.out(ansi.green('Dry Run Complete') + '\n')
      hint(
        'Dry run only — nothing was persisted. Once the diff looks right, properly provision with:',
        ['pear provision ' + sourceVerlink + ' ' + targetLink + ' ' + productionVerlink]
      )
      return
    }
    io.out('Staging to target...')
    if (res.changes === 0) io.out('(Empty)')
    io.out('\n' + ansi.green('Provisioned:'))
    io.out('  Verlink: ' + ansi.green(res.verlink))
    io.out('\n  Hashlink: ' + ansi.gray(res.hashlink) + '\n')
    hint('Keep the provisioned release available', ['pear seed ' + res.link])
    hint('Multisig for stakeholder-approved production', ['pear multisig keys get'])
  }

  // ── multisig ────────────────────────────────────────────────────────────

  const keys = {
    async get(cmd) {
      const name = world.keyName(cmd.args.name)
      let key = world.key(name)
      if (!key) {
        const input = await io.password('Password: ')
        if (!input) throw invalid('password required')
        const confirmation = await io.password('Confirm password: ')
        if (input !== confirmation) throw invalid('Passwords do not match')
        key = world.createKey(name, input)
      }
      const at = world.keyPaths(name)
      if (json(cmd)) {
        tag('keys', 'key', { name, pub: at.pub, prv: at.prv, publicKey: key.publicKey, at })
        return tag('keys', 'final', {})
      }
      io.out(name)
      io.out('  ' + at.pub + ' ' + key.publicKey)
      if (cmd.flags.secret) {
        io.out('  ' + at.prv + ' ' + ansi.dim('(the rehearsal has no real private key to show)'))
      }
      io.out('')
      hint('Add this public key to multisig.publicKeys in pear.json, then get the multisig link:', [
        'pear multisig link'
      ])
    },

    paths(cmd) {
      const at = world.keyPaths(world.keyName(cmd.args.name))
      if (json(cmd)) {
        tag('keys', 'key', { paths: true, pub: at.pub, prv: at.prv })
        return tag('keys', 'final', {})
      }
      io.out('public: ' + at.pub + '\nprivate: ' + at.prv + '\n')
    },

    list(cmd) {
      const all = Object.entries(world.state.keys).map(([name, key]) => ({
        name,
        publicKey: key.publicKey,
        owned: true,
        at: world.keyPaths(name)
      }))
      if (json(cmd)) {
        tag('keys', 'list', { keys: all })
        return tag('keys', 'final', {})
      }
      if (all.length === 0) return io.out('(no keys)\n')
      io.out(all.map((k) => k.name + '\n  ' + k.at.pub + ' ' + k.publicKey).join('\n\n') + '\n')
    },

    add() {
      io.err(
        ansi.yellow('  (rehearsal) ') +
          'keys add is not part of this rehearsal: every signer here is you.'
      )
    },

    remove(cmd) {
      const name = world.keyName(cmd.args.name)
      world.removeKey(name)
      if (json(cmd)) {
        tag('keys', 'removed', { name })
        return tag('keys', 'final', {})
      }
      io.out(`${ansi.tick} ${name} removed`)
    }
  }

  const config = (cmd) => cmd.flags.config || undefined

  // The lines multisig prints while it works.
  function progress(cmd, res, request, responses) {
    if (json(cmd)) return
    let message = (res.dryRun ? 'Verifying' : 'Committing') + ' request: ' + request
    if (responses.length) message += '\nResponses:\n - ' + responses.join('\n - ')
    io.out(message)
    io.out('Getting the source blobs...')
    io.out('Verifying the db core is requestable...')
    io.out(`Verifying safe to commit (source ${res.sourceKey} to multisig target ${res.key})`)
    io.out(res.dryRun ? 'Verifying...' : 'Committing...')
  }

  function summary(res) {
    return (
      `\nQuorum: ${res.quorum.total} / ${res.quorum.amount}\n` +
      (res.dryRun ? 'Dry-run: ' : 'Committed: ') +
      JSON.stringify(res.result, null, 2) +
      '\nlink: ' +
      res.link +
      '\nverlink: ' +
      res.verlink +
      '\n'
    )
  }

  const multisigCommands = {
    link(cmd) {
      const link = world.href(world.multisigLink(config(cmd)))
      if (json(cmd)) return tag('multisig', 'final', { success: true, link })
      io.out(link)
      hint(
        'Before requesting signatures, set this as the upgrade link in package.json, then produce a seeded, provisioned build against the multisig link:',
        ['pear multisig request <verlink>']
      )
    },

    async request(cmd) {
      const res = await guarded(() =>
        world.request(cmd.args.verlink, { file: config(cmd), force: !!cmd.flags.force })
      )
      if (!res) return
      if (json(cmd)) {
        tag('multisig', 'verify-db-requestable-start', {})
        return tag('multisig', 'final', { success: true, request: res.request })
      }
      // These lines go to standard output too, which is why a plain
      // `> request.txt` saves more than the request.
      io.out('Getting the source blobs...')
      io.out('Verifying the db core is requestable...')
      io.out('Verifying the blobs core is requestable...')
      io.out(res.request + '\n')
      hint('Send this request to each signer. Each signs it with their key:', [
        'pear multisig sign <request>'
      ])
      hint('Once signers return their responses, verify them:', [
        'pear multisig verify <source-link> <request> <response> [<response> ...]'
      ])
    },

    async sign(cmd) {
      const name = world.signer(cmd.args.request, cmd.args.name)
      // pear draws its password prompt on the terminal itself, which is why
      // the guide says sign must not be piped. What real pear does when it is
      // was not tried, so the rehearsal stops here in its own words.
      if (!io.tty) {
        io.err(
          ansi.yellow('  (rehearsal) ') +
            'sign asks for a password on the terminal, so it must not be piped or redirected. Run it plain; the response it prints can be completed with tab.'
        )
        return fail()
      }
      const input = await io.password('Password: ')
      const res = world.sign(cmd.args.request, name, input)
      if (json(cmd)) {
        tag('multisig', 'sign', res)
        return tag('multisig', 'final', {})
      }
      io.out('Response signed by ' + res.at.prv + ':\n\n' + res.response + '\n')
      hint('Send this response back to the release coordinator, who verifies and commits it.')
    },

    async verify(cmd) {
      const responses = cmd.rest || []
      const res = await guarded(() =>
        world.verify(cmd.args.sourceLink, cmd.args.request, responses, {
          file: config(cmd),
          forceDangerous: !!cmd.flags.forceDangerous
        })
      )
      if (!res) return
      if (json(cmd)) return tag('multisig', 'final', { success: true, ...res })
      progress(cmd, res, cmd.args.request, responses)
      await io.sleep(300)
      io.out(summary(res))
      if (responses.length === 0) {
        hint('Request verified. Once signers return their responses, verify again with them:', [
          'pear multisig verify <source-link> <request> <response> [<response> ...]'
        ])
      } else {
        hint('If verification passed, commit to go live:', [
          'pear multisig commit <source-link> <request> <response> [<response> ...]'
        ])
      }
    },

    async commit(cmd) {
      const responses = cmd.rest || []
      const res = await guarded(() =>
        world.commit(cmd.args.sourceLink, cmd.args.request, responses, {
          file: config(cmd),
          forceDangerous: !!cmd.flags.forceDangerous
        })
      )
      if (!res) return
      if (json(cmd)) return tag('multisig', 'final', { success: true, ...res })
      progress(cmd, res, cmd.args.request, responses)
      await io.sleep(300)
      let lines = `Committed (key ${res.key})\nWaiting for remote seeders to pick up the changes...`
      if (res.firstCommit) {
        lines += `Make sure ${res.link} is seeded. Once seeded, the process will continue. Do not exit until seeding is confirmed`
      }
      io.out(lines)
      if (!res.reach) {
        // Nobody else follows the link yet: the release is on this machine
        // only, and pear waits. Stopping it here is the thing not to do.
        io.err(
          ansi.yellow('  (rehearsal) ') +
            'No seeder follows the multisig link, so the commit waits, as it would for real. Leave it running and have the seeders run: pear seed ' +
            res.link
        )
        try {
          await io.enter(
            ansi.dim('  enter: the seeders have started seeding it   ctrl+c: stop the commit')
          )
        } catch (err) {
          world.aborted(res.key)
          throw err
        }
        world.seedSynced(res.key)
      }
      await io.sleep(500)
      io.out(summary(res))
      hint('The commit cannot propagate unless peers seed it. Seed the multisig link:', [
        'pear seed ' + res.link
      ])
    }
  }

  function multisig(cmd) {
    const parent = cmd.command.parent
    if (parent && parent.name === 'keys') return keys[cmd.command.name](cmd)
    return multisigCommands[cmd.command.name](cmd)
  }

  // ── info ────────────────────────────────────────────────────────────────

  async function info(cmd) {
    if (!cmd.args.link) {
      io.out(`  pear ${define.VERSION} (simulated)`)
      return
    }
    const res = await guarded(() => world.info(cmd.args.link))
    if (!res) return
    const { key, metadata, multisig: wantMultisig } = cmd.flags
    if (json(cmd)) {
      tag('info', 'retrieving', { link: res.link })
      if (res.empty) tag('info', 'empty', {})
      else {
        tag('info', 'info', {
          name: res.name,
          version: res.version,
          upgrade: res.upgrade,
          writable: res.writable,
          length: res.length,
          fork: 0,
          verlink: res.verlink,
          targets: res.targets.map((platform) => ({ platform }))
        })
      }
      return tag('info', 'final', { success: true })
    }
    const selected = key || metadata || wantMultisig
    if (key) io.out(res.link)
    if (!selected || metadata || res.empty) {
      io.out(`\n  Info:          ${ansi.green(cmd.args.link)}`)
    }
    // Nothing on the link yet: that is all pear says, whatever was asked for.
    if (res.empty) return io.out('[ Empty ]')
    if (!selected || metadata) {
      io.out(`  Verlink:       ${res.verlink}`)
      io.out(`  App:           ${res.name}@${res.version}`)
      io.out(`  Writable:      ${res.writable}\n`)
      if (res.targets.length) {
        io.out('  Targets:')
        for (const platform of res.targets) io.out(`    ${platform} (96.3MB)`)
        io.out('')
      }
      io.out(`  Drive Key:     ${ansi.gray(res.key)}`)
      io.out('  Drive Fork:    0')
      io.out(`  Drive Length:  ${res.length}\n`)
      io.out(`  Discovery Key: ${ansi.gray(res.discovery)}`)
      io.out(`\n  Upgrade:       ${ansi.gray(res.upgrade)}`)
    }
    if (wantMultisig) {
      if (!res.multisig) throw refuse('Link has no multisig signers')
      let out = `\n  Multisig Quorum: ${res.multisig.quorum} / ${res.multisig.publicKeys.length}\n  Public Signing Keys:`
      for (const k of res.multisig.publicKeys) out += '\n    ' + ansi.gray(k)
      io.out(out + '\n')
    }
  }

  // ── dump ────────────────────────────────────────────────────────────────
  // Enough of it for a signer to read what a release carries.

  async function dump(cmd) {
    const res = await guarded(() => world.info(cmd.args.link))
    if (!res) return
    const parsed = world.parse(cmd.args.link)
    const top = `/by-arch/${world.state.host}/app/${res.name}`
    if (cmd.flags.list) {
      if (!res.empty) {
        for (const path of ['/package.json', ...(res.targets.length ? [top] : [])]) io.out(path)
      }
      return
    }
    if (cmd.args.dir === '-' && parsed.pathname.endsWith('package.json') && !res.empty) {
      io.out(
        JSON.stringify({ name: res.name, version: res.version, upgrade: res.upgrade }, null, 2)
      )
      return
    }
    io.err(
      ansi.yellow('  (rehearsal) ') +
        'Nothing is written to disk here. Try: pear dump --list <link>, or pear dump <link>/package.json -'
    )
  }

  // ── the rest of pear ────────────────────────────────────────────────────

  function outside(cmd) {
    const path = []
    for (let c = cmd.command; c && c.parent; c = c.parent) path.unshift(c.name)
    io.err(
      ansi.yellow('  (rehearsal) ') +
        `pear ${path.join(' ')} is real, but the rehearsal does not simulate it.`
    )
  }

  function pear(cmd) {
    if (cmd.flags.v) return io.out(`v${define.VERSION} (simulated)`)
    io.out(cmd.command.overview())
  }

  return {
    pear,
    touch,
    stage,
    build: outside,
    seed,
    provision,
    multisig,
    info,
    dump,
    install,
    data: outside,
    changelog: outside,
    sidecar: outside,
    gc: outside,
    cores: outside,
    identity: outside,
    blindRelay: outside,
    versions: outside,
    blindPeer: outside,
    make
  }
}

function invalid(message) {
  const err = new Error(message)
  err.code = 'ERR_INVALID_INPUT'
  err.stack = 'Error: ' + message
  return err
}

function refuse(message) {
  const err = new Error(message)
  err.code = 'ERR_OPERATION_FAILED'
  err.info = { code: 'ERR_OPERATION_FAILED', message }
  return err
}

module.exports = { runners, usage, ansi }
