const test = require('brittle')
const os = require('bare-os')
const path = require('bare-path')
const fs = require('bare-fs')
const { KeyMsg, style } = require('bare-tui')
const KeyDecoder = require('bare-ansi-escapes/key-decoder')
const { World, Shell, Course, App, slips, facts, complete, store } = require('..')
const { parse, jq, text } = require('bare-rehearsal')

const strip = (s) => style.stripAnsi(s)

// A world, a shell on it, and a way to type a line and read what came back.
function rig(opts = {}) {
  const world = new World()
  const answers = opts.answers || {}
  const shell = new Shell(world, {
    speed: 0,
    onAsk: (label) => (label in answers ? answers[label] : 'pw'),
    onWait: opts.onWait || ((kind) => kind),
    onEdit: () => {
      const keys = Object.values(world.state.keys).map((k) => k.publicKey)
      world.setConfig({ multisig: { publicKeys: keys, namespace: 'pear-pal', quorum: 2 } })
      return true
    }
  })
  const course = new Course()
  async function sh(line) {
    const from = shell.lines.length
    const code = await shell.run(line)
    return {
      code,
      out: shell.lines
        .slice(from + 1)
        .map(strip)
        .join('\n')
    }
  }
  // Follow the course's own hints until it reaches the step called `id`.
  async function until(id, log) {
    for (let guard = 0; guard < 200; guard++) {
      if (course.step.id === id) return
      if (course.done(world)) {
        if (!course.next()) return
        continue
      }
      let h = course.hint(world)
      if (!h.command) h = course.hint(world)
      if (!h.command) throw new Error('no command hinted at ' + course.step.id + ': ' + h.text)
      const res = await sh(h.command)
      if (log) log.push({ step: course.step.id, command: h.command, ...res })
    }
    throw new Error('stuck at ' + course.step.id)
  }
  const f = () => facts(world)
  const href = (l) => world.href(l)
  const ver = (l) => world.verlink(l)
  return { world, shell, course, sh, until, f, href, ver }
}

// ── the order of operations ─────────────────────────────────────────────────

test('the hints alone lead through every step, and the user ends on the multisig link', async (t) => {
  const r = rig()
  const log = []
  await r.until('drill', log)
  t.is(r.course.step.id, 'drill')
  t.is(log.filter((l) => l.code !== 0 && l.code !== 130).length, 0, 'no hinted command is refused')
  const copy = r.world.state.installed
  t.alike(
    copy.path.map((p) => p.version),
    ['1.0.0', '1.0.1', '1.1.0', '1.2.0']
  )
  const f = r.f()
  t.is(copy.follows, f.m.href, 'follows the multisig link')
  t.is(copy.path[2].via, f.old.key, 'the bridge came over the old link')
  t.is(copy.path[3].via, f.m.key, 'the next release came over the multisig link')
  t.alike(slips(r.world), [], 'nothing slipped')
  t.is(f.m.link.writable, false)
  t.is(f.commits.length, 2)
})

test('goals of a step are not met before its work is done', async (t) => {
  const r = rig()
  for (const id of [
    'update',
    'bridge',
    'bridge-stage',
    'provision',
    'request',
    'sign',
    'commit',
    'publish',
    'routine'
  ]) {
    await r.until(id)
    const goals = r.course.check(r.world)
    t.is(goals.filter((g) => g.done).length, 0, `${id}: nothing ticked on arrival`)
  }
})

test('a build keeps the package.json it was made from', async (t) => {
  const r = rig()
  await r.until('bridge')
  const m = r.f().m
  // make first, then set the field: pear says nothing, and the build is wrong
  t.is((await r.sh('npm version minor')).code, 0)
  t.is((await r.sh('pear make --path out/make')).code, 0)
  t.is((await r.sh(`npm pkg set upgrade=${m.href}`)).code, 0)
  t.is(r.world.state.builds['out/make'].upgrade, r.href(r.f().old), 'still follows the old link')
  const goals = r.course.check(r.world)
  t.is(goals[0].done, true)
  t.is(goals[1].done, true)
  t.is(goals[2].done, false, 'the build goal waits for a build made after both')
  await r.sh('pear make --path out/make')
  t.is(r.course.done(r.world), true)
})

test('refusals come where pear refuses, in its words', async (t) => {
  const r = rig()
  let res

  res = await r.sh('pear multisig link')
  t.is(res.code, 1)
  t.ok(res.out.includes("ENOENT: no such file or directory, open '/home/you/pear-pal/pear.json'"))

  await r.until('install')
  const old = r.f().old
  res = await r.sh(`pear stage --json ${r.href(old)} nowhere`)
  t.ok(
    res.out.includes(
      'package.json not found in /home/you/pear-pal/nowhere. Pass --skip-package-json'
    )
  )
  res = await r.sh('pear stage pear://nope out/make')
  t.ok(res.out.includes('A valid pear link must be specified.'))

  await r.until('provision')
  const { stage, m, empty } = r.f()
  res = await r.sh(`pear stage ${m.href} out/make`)
  t.ok(res.out.includes('Session is not writable'), 'nobody stages to a multisig link')
  await r.sh('pear touch')
  const target = r.f().empty.find((l) => l !== stage)
  t.ok(target && empty.length === 0)
  res = await r.sh(`pear provision ${r.href(stage)} ${r.href(target)} pear://0.0.${m.key}`)
  t.ok(res.out.includes('sourceVerlink must be versioned'))
  res = await r.sh(`pear provision ${r.ver(stage)} ${r.href(target)} ${m.href}`)
  t.ok(res.out.includes('productionVerlink must be versioned'))
  res = await r.sh(`pear provision ${r.ver(stage)} nope pear://0.0.${m.key}`)
  t.ok(res.out.includes('A valid <target-link> must be specified.'))
  res = await r.sh(`pear provision --dry-run ${r.ver(stage)} ${r.href(target)} pear://0.0.${m.key}`)
  t.is(res.code, 0)
  t.is(target.length, 0, 'a dry run writes nothing')
  res = await r.sh(`pear provision ${r.ver(stage)} ${r.href(target)} pear://0.0.${m.key}`)
  t.is(res.code, 0)
  t.ok(res.out.includes('Provisioned:'))

  // not seeded: no request
  res = await r.sh(`pear multisig request ${r.ver(target)}`)
  t.ok(
    res.out.includes('SOURCE_CORE_INSUFFICIENT_PEERS: Source core is not well seeded (0/2 peers)')
  )
  res = await r.sh(`pear multisig request ${r.href(target)}`)
  t.ok(res.out.includes('A valid versioned source link must be specified'))
  await r.sh(`pear seed ${r.href(target)}`)
  res = await r.sh(`pear multisig request pear://0.99.${target.key}`)
  t.ok(res.out.includes('SOURCE_CORE_TOO_SMALL'))
  res = await r.sh(`pear multisig request ${r.ver(target)}`)
  t.is(res.code, 0)
  const request = r.f().request
  t.ok(request)

  res = await r.sh('pear multisig sign nonsense alice')
  t.ok(res.out.includes('Invalid request: nonsense'))
  res = await r.sh(`pear multisig sign ${request} mallory`)
  t.ok(res.out.includes('No private key found for "mallory"'))
  res = await r.sh(`pear multisig sign ${request} alice`)
  t.is(res.code, 0)
  const [alice] = r.f().responses
  res = await r.sh(`pear multisig commit ${r.ver(target)} ${request} ${alice}`)
  t.ok(res.out.includes('Insufficient quorum: 1 / 2'))
  res = await r.sh(`pear multisig verify ${r.ver(stage)} ${request} ${alice}`)
  t.ok(res.out.includes('SRC_KEY_MISMATCH'))
  res = await r.sh(`pear multisig verify ${r.ver(target)} ${request} ${alice}`)
  t.is(res.code, 0)
  t.ok(res.out.includes('Quorum: 1 / 2'))
  t.ok(res.out.includes('Dry-run: {'))
  t.is(r.f().m.link.length, 0, 'verify writes nothing')

  // a signature from a key the quorum does not list
  await r.sh('pear multisig keys get dave')
  res = await r.sh(`pear multisig sign ${request} dave`)
  const dave = Object.keys(r.world.state.responses).find(
    (k) => r.world.state.responses[k].name === 'dave'
  )
  res = await r.sh(`pear multisig verify ${r.ver(target)} ${request} ${alice} ${dave}`)
  t.ok(res.out.includes('Public key does not match'))
})

test('a wrong password does not sign', async (t) => {
  const r = rig({ answers: {} })
  await r.until('sign')
  const request = r.f().request
  r.shell.onAsk = () => 'not-it'
  const res = await r.sh(`pear multisig sign ${request} alice`)
  t.is(res.code, 1)
  t.ok(res.out.includes('Key decryption failed'))
  t.is(r.f().responses.length, 0)
})

test('a response signs one request and no other', async (t) => {
  const r = rig()
  await r.until('routine')
  const first = r.world.events('request')[0].request
  const old = Object.keys(r.world.state.responses)
  await r.until('drill')
  const f = r.f()
  const res = await r.sh(`pear multisig verify ${r.ver(f.prov)} ${f.request} ${old.join(' ')}`)
  t.is(res.code, 1)
  t.ok(res.out.includes('Signature was not made over this request'))
  t.not(first, f.request)
})

test('a release that does not continue the multisig link cannot be committed', async (t) => {
  const r = rig()
  await r.until('routine')
  const { old, m } = r.f()
  await r.sh('npm version minor')
  await r.sh('pear make --path out/make')
  const stage = r.f().reusable
  await r.sh(`pear stage ${r.href(stage)} out/make`)
  await r.sh('pear touch')
  const target = r.f().empty[0]
  // the mistake: production is the old link, not the multisig link
  let res = await r.sh(`pear provision ${r.ver(stage)} ${r.href(target)} ${r.ver(old)}`)
  t.is(res.code, 0, 'provision takes it')
  await r.sh(`pear seed ${r.href(target)}`)
  res = await r.sh(`pear multisig request ${r.ver(target)}`)
  t.is(res.code, 0, 'so does request')
  const request = r.world.events('request').pop().request
  res = await r.sh(`pear multisig verify ${r.ver(target)} ${request}`)
  t.is(res.code, 1)
  t.ok(res.out.includes('INCOMPATIBLE_SOURCE_AND_TARGET'))
  t.ok(res.out.includes('Committing this signing request will corrupt your core.'))
  t.is(r.course.check(r.world)[3].done, false, 'and the goal is not met')
  t.is(m.link.length, r.f().m.link.length)
})

test('the first commit waits for seeders; stopping it is a slip', async (t) => {
  const r = rig({ onWait: () => 'interrupt' })
  await r.until('provision')
  // provision and seed the release, but never have the seeders follow the multisig link
  for (let i = 0; i < 3; i++) {
    let h = r.course.hint(r.world)
    if (!h.command) h = r.course.hint(r.world)
    await r.sh(h.command)
  }
  r.course.next()
  const f = () => r.f()
  await r.sh(`pear multisig request ${r.ver(f().prov)}`)
  await r.sh(`pear multisig sign ${f().request} alice`)
  await r.sh(`pear multisig sign ${f().request} bob`)
  await r.sh(`pear multisig verify ${r.ver(f().prov)} ${f().request} ${f().responses.join(' ')}`)
  const res = await r.sh(
    `pear multisig commit ${r.ver(f().prov)} ${f().request} ${f().responses.join(' ')}`
  )
  t.is(res.code, 130, 'stopped with ctrl+c')
  t.ok(res.out.includes('Committed (key ' + f().m.key + ')'))
  t.ok(res.out.includes('Do not exit until seeding is confirmed'))
  t.is(f().m.link.length, 5, 'the release was already written')
  t.is(r.world.seeded(f().m.link), false, 'and nobody else has it')
  t.alike(
    slips(r.world).map((s) => s.id),
    ['commit-stopped']
  )
  // the next release cannot be committed onto a link nobody serves
  await r.sh('npm version minor')
  await r.sh('pear make --path out/make')
  await r.sh(`pear stage ${r.href(f().reusable)} out/make`)
  await r.sh(`pear provision ${r.ver(f().stage)} ${r.href(f().prov)} ${r.ver(f().m.link)}`)
  await r.sh(`pear seed ${r.href(f().prov)}`)
  await r.sh(`pear multisig request ${r.ver(f().prov)}`)
  const again = await r.sh(`pear multisig verify ${r.ver(f().prov)} ${f().request}`)
  t.ok(again.out.includes('TARGET_CORE_INSUFFICIENT_PEERS'))
  await r.sh(`pear seed ${f().m.href}`)
  t.is((await r.sh(`pear multisig verify ${r.ver(f().prov)} ${f().request}`)).code, 0)
})

test('enter at a waiting commit stands for the seeders starting', async (t) => {
  const r = rig({ onWait: (kind) => kind })
  await r.until('provision')
  for (let i = 0; i < 3; i++) {
    let h = r.course.hint(r.world)
    if (!h.command) h = r.course.hint(r.world)
    await r.sh(h.command)
  }
  const f = () => r.f()
  await r.sh(`pear multisig request ${r.ver(f().prov)}`)
  await r.sh(`pear multisig sign ${f().request} alice`)
  await r.sh(`pear multisig sign ${f().request} carol`)
  const res = await r.sh(
    `pear multisig commit ${r.ver(f().prov)} ${f().request} ${f().responses.join(' ')}`
  )
  t.is(res.code, 0)
  t.ok(res.out.includes('Quorum: 2 / 2'))
  t.is(r.world.seeded(f().m.link), true)
  t.alike(
    slips(r.world).map((s) => s.id),
    ['no-verify'],
    'committing without a verify is the one slip'
  )
})

test('what pear lets through is noticed: slips', async (t) => {
  let r = rig()
  await r.until('make')
  await r.sh('pear make --path out/make') // before the upgrade field is set
  await r.sh(`pear stage ${r.href(r.f().old)} out/make`)
  await r.sh(`pear stage ${r.href(r.f().old)} .`) // the project folder
  t.alike(
    slips(r.world).map((s) => s.id),
    ['no-upgrade', 'source-staged']
  )

  r = rig()
  await r.until('bridge-stage')
  await r.sh(`pear stage ${r.href(r.f().old)} out/make`) // the bridge, straight onto the old link
  t.alike(
    slips(r.world).map((s) => s.id),
    ['bridge-early']
  )
  await r.sh(`pear seed ${r.href(r.f().old)}`)
  t.is(
    r.world.state.installed.follows,
    r.f().m.href,
    'the user was sent to a link with nothing on it'
  )
  t.is(r.f().m.link.length, 0)

  r = rig()
  await r.until('request')
  const res = await r.sh(`pear multisig request --force ${r.ver(r.f().prov)}`)
  t.is(res.code, 0)
  t.alike(
    slips(r.world).map((s) => s.id),
    ['forced']
  )
  t.is(r.course.check(r.world)[0].done, false, 'a forced request does not meet the goal')

  r = rig()
  await r.until('routine')
  await r.sh(`npm pkg set upgrade=${r.href(r.f().old)}`)
  await r.sh('npm version patch')
  await r.sh('pear make --path out/old')
  await r.sh(`pear stage ${r.href(r.f().old)} out/old`)
  t.alike(
    slips(r.world).map((s) => s.id),
    ['old-link-reused']
  )
  const news = r.course.news(r.world)
  t.is(news.length, 1)
  t.is(r.course.news(r.world).length, 0, 'a slip is pointed out once')
})

test('seeders hold what they were last given', async (t) => {
  const r = rig()
  await r.until('update')
  const old = r.f().old
  await r.sh('npm version patch')
  await r.sh('pear make --path out/make')
  await r.sh(`pear stage ${r.href(old)} out/make`)
  t.is(r.world.seeded(old), false)
  t.is(r.world.state.installed.version, '1.0.0', 'the copy has not moved')
  const res = await r.sh(`pear seed --until-sync $SEEDER_1 --until-sync $SEEDER_2 ${r.href(old)}`)
  t.is(res.code, 0, 'until-sync ends by itself')
  t.is(r.world.state.installed.version, '1.0.1')
})

test('install needs a seeded build', async (t) => {
  const r = rig({ onWait: () => 'interrupt' })
  await r.sh('pear touch')
  const link = r.href(r.f().old)
  let res = await r.sh(`pear install ${link}`)
  t.is(res.code, 130)
  t.ok(res.out.includes('(rehearsal)'), "said in the rehearsal's voice, not as a pear error")
  t.is(r.world.state.installed, null)
  await r.sh(`npm pkg set upgrade=${link}`)
  await r.sh(`pear stage ${link} .`)
  await r.sh(`pear seed ${link}`)
  res = await r.sh(`pear install ${link}`)
  t.ok(res.out.includes('no build'))
  t.is(r.world.state.installed, null)
})

test('the multisig link depends on the keys, their order, the namespace and the quorum, and nothing else', async (t) => {
  const r = rig()
  await r.until('config')
  const keys = Object.values(r.world.state.keys).map((k) => k.publicKey)
  const link = (publicKeys, namespace, quorum) =>
    r.world.multisigKey({ publicKeys, namespace, quorum })
  const base = link(keys, 'pear-pal', 2)
  t.is(base, link(keys.slice(), 'pear-pal', 2))
  t.not(base, link([keys[1], keys[0], keys[2]], 'pear-pal', 2), 'order')
  t.not(base, link(keys, 'pear-pal', 3), 'quorum')
  t.not(base, link(keys, 'other', 2), 'namespace')
  t.not(base, link(keys.slice(0, 2), 'pear-pal', 2), 'keys')

  r.world.setConfig({ multisig: { publicKeys: keys, quorum: 2 } })
  let res = await r.sh('pear multisig link')
  t.ok(res.out.includes('multisig.namespace field required in /home/you/pear-pal/pear.json'))
  r.world.setConfig({ multisig: { publicKeys: ['abc'], quorum: 2, namespace: 'x' } })
  res = await r.sh('pear multisig link')
  t.ok(res.out.includes('Invalid publicKeys signing key: abc'))
  r.world.setConfig({})
  res = await r.sh('pear multisig link')
  t.ok(res.out.includes('multisig field required in'))
})

// ── the terminal ────────────────────────────────────────────────────────────

test("pear's own grammar: usage errors and help come from its definitions", async (t) => {
  const r = rig()
  let res = await r.sh('pear seed --nope')
  t.is(res.code, 1)
  t.ok(res.out.includes('Unrecognized Flag: --nope'))
  t.ok(res.out.includes('pear seed [flags] <link>'), 'with the usage')

  res = await r.sh('pear multisig request')
  t.is(res.code, 1)
  t.ok(res.out.includes('pear multisig request [flags] <verlink>'))

  res = await r.sh('pear multisig sign --help')
  t.is(res.code, 0)
  t.ok(res.out.includes('Sign a multisig request using a local signing key.'))
  t.ok(res.out.includes('[name=default]'))

  res = await r.sh('pear')
  t.ok(res.out.includes('provision'))
  t.ok(res.out.includes('Production signing coordination'))

  res = await r.sh('pear touch --json')
  const line = JSON.parse(res.out)
  t.is(line.cmd, 'touch')
  t.is(line.tag, 'final')
  t.ok(/^pear:\/\/[a-z0-9]{52}$/.test(line.data.link))

  res = await r.sh('pear versions')
  t.ok(res.out.includes('does not simulate'))
  res = await r.sh('git status')
  t.is(res.code, 127)
  t.ok(res.out.includes('git: command not found'))
  t.ok(res.out.includes('this terminal knows'))
})

test('just enough shell', async (t) => {
  t.alike(
    parse(`a "b c" 'd $X' e\\ f`)[0].pipeline[0].words.map((w) => w.map((p) => p.v).join('')),
    ['a', 'b c', 'd $X', 'e f']
  )
  t.is(parse('a | b > f.txt; c && d').length, 3)
  t.exception(() => parse('echo "open'))
  t.exception(() => parse('echo $(open'))
  t.alike(
    jq(
      'select(.tag == "final") | .data.request',
      '{"tag":"x"}\n{"tag":"final","data":{"request":"r"}}\n'
    ),
    ['r']
  )

  const r = rig()
  let res = await r.sh('L=$(pear touch --json | jq -r .data.link); echo "got $L"')
  t.ok(/^got pear:\/\/[a-z0-9]{52}$/.test(res.out))
  res = await r.sh('pear touch > link.txt')
  t.is(res.code, 0)
  t.ok(
    /^pear:\/\/[a-z0-9]{52}$/.test(r.world.readFile('link.txt').trim()),
    'only standard output is saved'
  )
  res = await r.sh('pear info "$(cat link.txt)"')
  t.ok(res.out.includes('[ Empty ]'))
  res = await r.sh('cat nothing.txt')
  t.is(res.code, 1)
  res = await r.sh('npm version 1.0.0-rc.1 && cat package.json')
  t.ok(res.out.includes('"version": "1.0.0-rc.1"'))
  res = await r.sh('false-start && echo no')
  t.absent(res.out.includes('\nno'))
})

test('the documented way to keep a request in a file', async (t) => {
  const r = rig()
  await r.until('request')
  const pv = r.ver(r.f().prov)
  let res = await r.sh(
    `pear multisig request --json ${pv} | jq -r 'select(.tag=="final") | .data.request' > request.txt`
  )
  t.is(res.code, 0)
  const request = r.world.readFile('request.txt').trim()
  t.is(request, r.f().request)
  res = await r.sh(`pear multisig request ${pv} > plain.txt`)
  t.not(
    r.world.readFile('plain.txt').trim(),
    request,
    'without --json the file holds the progress lines too'
  )
  res = await r.sh('pear multisig sign "$(cat request.txt)" alice > alice.txt')
  t.is(res.code, 1, 'sign cannot be redirected')
  t.is(r.f().responses.length, 0)
  res = await r.sh('pear multisig sign "$(cat request.txt)" alice')
  t.is(res.code, 0)
  t.is(r.f().responses.length, 1)
})

test('pear asks before staging a folder with no package.json', async (t) => {
  const r = rig({ answers: { 'Stage folder without package.json? ': 'stage' } })
  await r.sh('pear touch')
  const link = r.href(r.f().old)
  const res = await r.sh(`pear stage ${link} dist`)
  t.is(res.code, 1)
  t.ok(res.out.includes('To confirm type "STAGE"'))
  t.ok(res.out.includes('uppercase STAGE to confirm'))
  t.is(r.f().old.length, 0)
})

test('a build made in the project folder: ls shows it, and the project folder is staged', async (t) => {
  // pear make with no --path writes by-arch into the project folder (pear 3.8.1).
  const r = rig({ answers: { 'Stage folder without package.json? ': 'STAGE' } })
  await r.until('make')
  await r.sh(`npm pkg set upgrade=${r.href(r.f().old)}`)
  let res = await r.sh('pear make')
  const app = `by-arch/${r.world.state.host}/app/pear-pal`
  t.ok(res.out.includes('Build finished: ' + app))
  t.ok(r.course.done(r.world))
  r.course.next()
  t.is(r.course.step.id, 'stage')

  t.is((await r.sh('ls')).out, 'bin.js  by-arch/  package.json')
  t.is((await r.sh('ls by-arch')).out, r.world.state.host + '/')
  t.is((await r.sh(`ls by-arch/${r.world.state.host}/app`)).out, 'pear-pal')

  const nudge = r.course.hint(r.world)
  t.ok(nudge.text.includes('the project folder, ., is the one to stage'), nudge.text)
  t.absent(nudge.text.includes('not the project folder'))
  const link = r.href(r.f().old)
  t.is(r.course.hint(r.world).command, `pear stage ${link} .`)

  for (const dir of ['by-arch', app]) {
    res = await r.sh(`pear stage ${link} ${dir}`)
    t.is(res.code, 1)
    t.ok(res.out.includes(`${dir} is part of the build, without the package.json`), res.out)
    t.ok(res.out.includes('which holds both: . (the project folder)'))
    t.absent(res.out.includes('Nothing in this rehearsal wrote to'))
  }
  t.is(r.f().old.length, 0, 'nothing was staged')

  res = await r.sh(`pear stage ${link} .`)
  t.is(res.code, 0)
  t.ok(res.out.includes('+ /' + app))
  t.ok(r.course.check(r.world)[0].done, 'the build is staged on the link')
  t.alike(
    r.course.slips(r.world).map((s) => s.id),
    []
  )
})

test('a folder that holds the build folder is not it', async (t) => {
  const r = rig({ answers: { 'Stage folder without package.json? ': 'STAGE' } })
  await r.until('stage')
  t.is((await r.sh('ls out')).out, 'make/')
  t.is((await r.sh('ls out/make')).out, 'by-arch/  package.json')
  const res = await r.sh(`pear stage ${r.href(r.f().old)} out`)
  t.is(res.code, 1)
  t.ok(res.out.includes('out holds the folder pear make wrote to, out/make. Stage that one.'))
})

test('tab offers what fits the place', async (t) => {
  const r = rig()
  await r.until('request')
  const at = (line) =>
    complete(line, line.length, { shell: r.shell, world: r.world, words: ['hint'] })
  const values = (line) => at(line).items.map((i) => i.value)
  const f = r.f()

  t.alike(values('pe'), ['pear'])
  t.alike(values('pear multisig '), ['keys', 'link', 'request', 'sign', 'verify', 'commit'])
  t.ok(values('pear seed --').includes('--until-sync'))
  t.ok(
    values('pear seed ').every((v) => /^pear:\/\/[a-z0-9]{52}$/.test(v)),
    'links where pear wants a link'
  )
  t.ok(
    values('pear multisig request ').every((v) => /^pear:\/\/0\.\d+\./.test(v)),
    'verlinks where it wants a verlink'
  )
  t.is(values('pear multisig request ')[0], r.ver(f.prov), 'newest first')
  t.ok(at('pear multisig request ').items[0].note.includes('provisioned'))
  t.ok(values('pear provision a b ').includes(`pear://0.0.${f.m.key}`))
  t.alike(values(`pear stage ${r.href(f.old)} `), ['out/make', '.'])
  t.alike(values('npm pkg set up'), ['upgrade='])
  t.ok(values('npm pkg set upgrade=').includes(f.m.href))
  t.ok(values('cat ').includes('pear.json'))
  t.alike(values('pear multisig sign x '), ['alice', 'bob', 'carol'])
  t.alike(
    values('pear seed --until-sync '),
    r.world.state.peers.map((p) => p.key)
  )
  t.alike(values('h'), ['hint'])

  await r.sh(`pear multisig request ${r.ver(f.prov)}`)
  await r.sh(`pear multisig sign ${r.f().request} alice`)
  const responses = values(`pear multisig verify ${r.ver(f.prov)} ${r.f().request} `)
  t.alike(responses, r.f().responses)
  t.alike(
    values(`pear multisig verify ${r.ver(f.prov)} ${r.f().request} ${responses[0]} `),
    [],
    'not the same one twice'
  )
})

// ── the screen ──────────────────────────────────────────────────────────────

// An App with nothing behind it, and a way to press keys.
function screen(opts = {}) {
  const app = new App({ keep: false, speed: 0, ...opts })
  const decoder = new KeyDecoder()
  const keys = []
  decoder.on('data', (k) => keys.push(new KeyMsg(k)))
  const settle = () => new Promise((resolve) => setTimeout(resolve, 2))
  // `wait`: a lone escape is only told apart from a sequence after half a second.
  async function type(s, wait = 0) {
    decoder.write(Buffer.from(s))
    await settle()
    if (wait) await new Promise((resolve) => setTimeout(resolve, wait))
    while (keys.length) app.update(keys.shift())
    for (let i = 0; i < 50 && app.shell.busy && !app.shell.pending && !app.editor; i++) {
      await settle()
    }
    await settle()
  }
  const resize = (width, height) => app.update({ type: 'resize', width, height })
  const rows = () => app.view().split('\n')
  const shown = () => rows().map(strip).join('\n')
  return { app, type, resize, rows, shown }
}

test('the screen always fits the terminal', async (t) => {
  const s = screen()
  await s.type('pear touch\r')
  await s.type(
    'pear multisig request --json pear://0.5.cgss6ciuice6f89rztxgm9cemq1o4ormjt75y9knduh6bcn965ay | jq -r .data\r'
  )
  for (const [w, h] of [
    [40, 10],
    [60, 16],
    [80, 24],
    [124, 34],
    [200, 50]
  ]) {
    s.resize(w, h)
    const rows = s.rows()
    t.is(rows.length, h, `${w}x${h}: as many rows as the terminal has`)
    t.is(rows.filter((row) => text.width(row) > w).length, 0, `${w}x${h}: no row too wide`)
  }
})

test('typing through the first steps: tab, goals, enter to go on', async (t) => {
  const s = screen()
  s.resize(100, 30)
  t.ok(s.shown().includes('step 1 of 16'))
  t.ok(s.shown().includes('○ there is a link to release on'))
  await s.type('pe\tto\t')
  t.is(s.app.input, 'pear touch ')
  await s.type('\r')
  t.ok(s.shown().includes('✔ there is a link to release on'))
  t.ok(s.shown().includes('Step done.'))
  await s.type('\r')
  t.is(s.app.course.step.id, 'make')
  await s.type('npm pkg set up\t\t')
  t.is(s.app.input, 'npm pkg set upgrade=' + s.app.world.href(s.app.world.links()[0]) + ' ')
  await s.type('\r')
  await s.type('hint\r')
  t.ok(s.shown().includes('pear make builds the app'))
  t.absent(s.shown().includes('$ pear make --path out/make'), 'the first hint is a nudge')
  await s.type('hint\r')
  t.ok(s.shown().includes('$ pear make --path out/make'), 'the second is the command')
  await s.type('\r')
  t.is(s.app.course.step.id, 'make', 'enter does not go on from a step that is not done')
  await s.type('\x1b[A\x1b[A')
  t.is(
    s.app.input,
    'npm pkg set upgrade=' + s.app.world.href(s.app.world.links()[0]) + ' ',
    'up recalls earlier lines'
  )
  await s.type('\x1b[B\x1b[B')
  t.is(s.app.input, '', 'and down comes back to the line being typed')
  await s.type('pear x')
  await s.type('\x03')
  t.is(s.app.input, '')
})

test('a password is typed blind, and the editor writes pear.json', async (t) => {
  const s = screen()
  s.resize(100, 34)
  await s.type('pear multisig keys get alice\r')
  t.is(s.app.shell.pending.kind, 'password')
  await s.type('secret')
  t.ok(s.shown().includes('Password: ******'))
  t.absent(s.shown().includes('secret'))
  await s.type('\r')
  await s.type('nope\r')
  t.ok(s.shown().includes('Passwords do not match'))
  t.alike(Object.keys(s.app.world.state.keys), [])
  for (const name of ['alice', 'bob']) {
    await s.type(`pear multisig keys get ${name}\r`)
    await s.type('pw\r')
    await s.type('pw\r')
  }
  t.alike(Object.keys(s.app.world.state.keys), ['alice', 'bob'])

  await s.type('nano pear.json\r')
  t.ok(s.app.editor)
  t.ok(s.shown().includes('a stand-in for your editor'))
  await s.type('\x1b[B \x1b[A \x1b[B\x1b[B') // bob first, then alice, on to the namespace
  await s.type('my-org/pal\r2')
  t.ok(s.shown().includes('"namespace": "my-org/pal"'))
  await s.type('\r')
  t.absent(s.app.editor)
  const keys = s.app.world.state.keys
  t.alike(s.app.world.state.config, {
    multisig: {
      publicKeys: [keys.bob.publicKey, keys.alice.publicKey],
      namespace: 'my-org/pal',
      quorum: 2
    }
  })
  await s.type('nano pear.json\r')
  await s.type('x', 0)
  await s.type('\x1b', 600)
  t.absent(s.app.editor, 'esc leaves it as it was')
  t.is(s.app.world.state.config.multisig.namespace, 'my-org/pal')
})

test('a rehearsal is kept between runs', async (t) => {
  const file = path.join(os.tmpdir(), `multisig-rehearsal-test-${os.pid()}-${Date.now()}.json`)
  t.teardown(() => {
    store.clear(file)
    fs.rmSync(file.replace(/\.json$/, '.journal.jsonl'), { force: true })
  })
  let s = screen({ keep: true, state: file })
  await s.type('pear touch\r')
  await s.type('\r')
  const link = s.app.world.href(s.app.world.links()[0])
  t.ok(fs.existsSync(file))

  s = screen({ keep: true, state: file })
  s.resize(100, 30)
  t.is(s.app.course.step.id, 'make', 'at the step it was left at')
  t.is(s.app.world.href(s.app.world.links()[0]), link, 'in the same world')
  t.ok(s.shown().includes('picked up where you left off'))
  await s.type('\x1b[A')
  t.is(s.app.input, 'pear touch', 'with its history')

  await s.type('\x03reset\r')
  t.is(s.app.world.links().length, 1, 'reset asks first')
  await s.type('reset yes\r')
  t.is(s.app.world.links().length, 0)
  t.is(s.app.course.step.id, 'touch')

  s = screen({ keep: true, state: file, fresh: true })
  t.is(s.app.course.step.id, 'touch')
})

test('the drill starts in a world of its own', async (t) => {
  const s = screen()
  s.resize(100, 30)
  await s.type('pear touch\r')
  await s.type('drill\r')
  t.is(s.app.course.step.id, 'touch', 'not without a yes')
  await s.type('drill yes\r')
  t.is(s.app.course.step.id, 'drill')
  t.is(s.app.world.links().length, 0)
  t.is(s.app.shell.world, s.app.world, 'the terminal is in the new world')
  await s.type('hint\r')
  t.ok(s.shown().includes('No hints in this one'))
  await s.type('pear touch\r')
  t.is(s.app.world.links().length, 1)
})

test('the drill can be finished, and ends with a summary', async (t) => {
  const s = screen()
  s.resize(100, 30)
  await s.type('drill yes\r')
  t.is(s.app.course.step.id, 'drill')

  // Someone who knows the way: the course's own hints, run against the drill's
  // world, typed through the screen.
  const ghost = new Course()
  async function answer() {
    for (let i = 0; i < 10 && s.app.shell.busy; i++) {
      const pending = s.app.shell.pending
      if (s.app.editor) {
        await s.type(' \x1b[B \x1b[B \x1b[B') // alice, bob, carol, in that order
        await s.type('pear-pal\r2\r')
      } else if (pending && pending.kind === 'password') await s.type('pw\r')
      else if (pending && pending.kind === 'enter') await s.type('\r')
      else if (pending && pending.kind === 'wait') await s.type('\x03')
      else await new Promise((resolve) => setTimeout(resolve, 5))
    }
  }
  for (let guard = 0; guard < 200 && ghost.step.id !== 'drill'; guard++) {
    if (ghost.done(s.app.world)) {
      ghost.next()
      continue
    }
    let h = ghost.hint(s.app.world)
    if (!h.command) h = ghost.hint(s.app.world)
    await s.type(h.command + '\r')
    await answer()
  }
  t.is(ghost.step.id, 'drill', 'the way through was found')

  const goals = s.app.course.check(s.app.world)
  t.is(goals.length, 8)
  t.is(goals.filter((g) => g.done).length, 8, 'every drill goal is met')
  t.alike(slips(s.app.world), [])

  await s.type('\r')
  t.is(s.app.course.finished, true)
  s.resize(100, 60)
  t.ok(s.shown().includes('That is the whole migration, from memory.'))
  t.ok(s.shown().includes('Nothing slipped past'))
  t.ok(s.shown().includes('What is different for real'))

  const before = s.app.world
  await s.type('drill\r')
  t.not(s.app.world, before, 'a finished rehearsal starts the drill again without asking')
  t.is(s.app.world.links().length, 0)
  t.is(s.app.course.check(s.app.world).filter((g) => g.done).length, 0)
})

test('slips are counted afresh in the drill', (t) => {
  const course = new Course({ index: 14, told: ['source-staged@0'] })
  course.next()
  t.is(course.step.id, 'drill')
  t.alike(course.told, [])
})

test('the password typed is not kept', async (t) => {
  const file = path.join(os.tmpdir(), `multisig-rehearsal-test-${os.pid()}-${Date.now()}-pw.json`)
  const journal = file.replace(/\.json$/, '.journal.jsonl')
  t.teardown(() => {
    store.clear(file)
    fs.rmSync(journal, { force: true })
  })
  const s = screen({ keep: true, state: file })
  await s.type('pear multisig keys get alice\r')
  await s.type('correct-horse-battery\r')
  await s.type('correct-horse-battery\r')
  await s.type('links\r')
  t.ok(s.app.world.key('alice'))
  const saved = fs.readFileSync(file, 'utf8')
  t.absent(saved.includes('correct-horse-battery'), 'not in the saved rehearsal')
  t.absent(s.app.shell.lines.join('\n').includes('correct-horse-battery'), 'not on screen')
  const kept = fs.readFileSync(journal, 'utf8')
  t.ok(kept.includes('pear multisig keys get alice'), 'the journal has the command')
  t.absent(kept.includes('correct-horse-battery'), 'and not the password')
})

// ── feedback and reports (bare-rehearsal's, on this workshop) ───────────────

test('a note on a step, and a report that says which pear and which workshop it was', async (t) => {
  const { play, replay, screen: onScreen } = require('bare-rehearsal/testing')
  const workshop = require('../lib/workshop')
  const s = onScreen(workshop)
  s.resize(100, 34)
  const { problems } = await play(workshop, { screen: s, until: 'keys', password: 'correct-horse' })
  t.alike(problems, [])
  await s.type('pear multisig keys get alice\r')
  await s.type('\x1bOQ') // F2, at the password prompt
  await s.type("which password is this, mine or the key's?\x13")
  t.is(s.app.shell.pending.kind, 'password', 'the prompt is still waiting')
  await s.type('correct-horse\rcorrect-horse\r')
  const r = s.app.report()
  t.alike(r.about.tool, { name: 'pear', version: '3.8.1' })
  t.is(r.about.package.name, 'multisig-rehearsal')
  t.ok(/^sha256:/.test(r.about.fingerprint))
  const note = r.journal.find((e) => e.type === 'feedback')
  t.is(note.step, 'keys')
  t.ok(note.unmet.length > 0, 'with what was still to do')
  t.ok(note.last.includes('pear multisig keys get alice'))
  const json = JSON.stringify(r)
  t.absent(json.includes('correct-horse'), 'no password in the report')
  t.ok(r.journal.filter((e) => e.type === 'ask').every((e) => e.answer === 'secret-1'))
  const again = await replay(r, workshop)
  t.ok(again.same, 'replayed on this workshop, it goes the same way')
})

// ── against real pear ───────────────────────────────────────────────────────

test("pear's help and usage errors, as pear 3.8.1 prints them", async (t) => {
  // Captured from pear v3.8.1 by scripts/capture-pear-help.js. Two differences
  // are on purpose: the header's second line (pear prints its upgrade link
  // there) and terminal hyperlinks (printed here as plain text).
  const real = require('./fixtures/pear-3.8.1-help.json')
  const norm = (s) =>
    strip(s.replace(/\x1b\]8;;[^\x07]*\x07/g, '')) // eslint-disable-line no-control-regex
      .replace(/^Pear ~ Welcome to the Internet of Peers\n.*\n/m, '<header>\n')
      .replace(/\n+$/, '')
  const r = rig()
  for (const [line, { out, code }] of Object.entries(real)) {
    const res = await r.sh(('pear ' + line).trim())
    t.is(norm(res.out), norm(out), `pear ${line}`)
    t.is(res.code === 0, code === 0, `pear ${line}: exit ${code}`)
  }
})

test('a report that begins part way has the world without any password check', async (t) => {
  const { screen: onScreen } = require('bare-rehearsal/testing')
  const workshop = require('../lib/workshop')
  const file = path.join(
    os.tmpdir(),
    `multisig-rehearsal-test-${os.pid()}-${Date.now()}-share.json`
  )
  const journal = file.replace(/\.json$/, '.journal.jsonl')
  t.teardown(() => {
    store.clear(file)
    fs.rmSync(journal, { force: true })
  })
  let s = onScreen(workshop, { keep: true, state: file })
  await s.type('pear multisig keys get alice\rcorrect-horse\rcorrect-horse\r')
  await s.type('\x04')
  const check = JSON.parse(fs.readFileSync(file, 'utf8')).world.keys.alice.check
  t.ok(check, 'the saved rehearsal has its digest')
  fs.rmSync(journal) // as a rehearsal saved before journals were kept
  s = onScreen(workshop, { keep: true, state: file })
  const r = s.app.report()
  const snap = r.journal.find((e) => e.type === 'snapshot')
  t.ok(snap.world.keys.alice.publicKey, 'the snapshot has the key')
  t.is(snap.world.keys.alice.check, null, 'and not the check')
  t.absent(JSON.stringify(r).includes(check.split(':')[1]), 'which is nowhere in the report')
})

test('the footer at 80 columns keeps hint, help, F2 and leaving', async (t) => {
  const s = screen()
  s.resize(80, 24)
  await s.type('pear touch\r')
  const foot = strip(s.app.view().split('\n').pop())
  for (const word of ['hint', 'links', 'help', 'F2 feedback', 'ctrl+d leave']) {
    t.ok(foot.includes(word), word)
  }
})

test('a commit that waits for seeders: enter, or ctrl+c and its slip, replayed as they went', async (t) => {
  const { play, replay } = require('bare-rehearsal/testing')
  const workshop = require('../lib/workshop')
  // the hinted session, to the commit, without seeding the multisig link
  const { s } = await play(workshop, { until: 'publish' })
  const journal = s.app.journal.entries()
  const commit = journal.find(
    (e) => e.type === 'command' && e.line.startsWith('pear multisig commit')
  )
  const multisig = s.app.world.href(s.app.world.links().find((l) => l.kind === 'multisig'))
  const seed = journal.find((e) => e.type === 'command' && e.line === 'pear seed ' + multisig)
  t.ok(commit && seed)
  const end = journal.findIndex((e) => e.type === 'result' && e.n === seed.n && e.code !== null)
  const skipped = journal.filter((e, i) => !(i >= journal.indexOf(seed) && i <= end))

  for (const how of ['\r', '\x03']) {
    const there = await replay(skipped, workshop, { until: (e) => e === commit })
    const at = there.screen
    await at.type(commit.line + '\r')
    t.is(at.app.shell.pending && at.app.shell.pending.kind, 'enter', 'the commit waits')
    await at.type(how)
    const mine = at.app.journal.entries()
    t.is(mine.filter((e) => e.type === 'result').pop().code, how === '\r' ? 0 : 130)
    t.is(
      mine.some((e) => e.type === 'slip' && e.id === 'commit-stopped'),
      how === '\x03'
    )
    const again = await replay(mine, workshop)
    t.ok(again.same, (how === '\r' ? 'enter' : 'ctrl+c') + ': replayed the same')
  }
})

// ── where learners got stuck ────────────────────────────────────────────────
// Each starts at the step with `play`, then types what the learner typed (from
// their report's journal: the command lines, nothing else of theirs).

test('stage: a learner who puts the folder first sees the order in the step', async (t) => {
  const { play, strip } = require('bare-rehearsal/testing')
  const workshop = require('../lib/workshop')
  const { s, problems } = await play(workshop, { until: 'stage' })
  t.alike(problems, [])
  s.resize(80, 24)
  await s.type('pear stage out/make\r')
  const printed = s.app.shell.lines.map(strip).join('\n')
  t.ok(printed.includes('A valid pear link must be specified'), "pear's own refusal")
  const panel = s.panel()
  t.ok(panel.includes('pear stage <link> <dir>'), 'the step gives the order')
  t.ok(panel.includes('the link first'), 'and says it')
})

test('keys: the step says how to name a key, and that the name stays on this machine', async (t) => {
  const { play } = require('bare-rehearsal/testing')
  const workshop = require('../lib/workshop')
  const { s, problems } = await play(workshop, { until: 'keys', password: 'pw' })
  t.alike(problems, [])
  s.resize(80, 24)
  await s.type('pear multisig keys get\r')
  await s.type('\x03') // at its password prompt
  await s.type('pear multisig keys alice\r')
  const panel = s.panel()
  t.ok(panel.includes('pear multisig keys get <name>'), 'the step names the command')
  t.ok(panel.includes('pear.json gets the public key'), 'what pear.json takes')
  t.ok(panel.includes('signing takes the name'), 'what the name is for')
})
