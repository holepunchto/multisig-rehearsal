const crypto = require('bare-crypto')
const { fake } = require('bare-rehearsal')

// The simulated world: what pear would have on disk and on the network.
//
// This file is the order of operations. Every command the rehearsal fakes is a
// method here, and each one refuses exactly where real pear refuses, with
// pear's own code and wording (hyper-multisig's errors, the sidecar's link
// checks). Where real pear accepts a mistake without a word (a build made
// before `upgrade` was set, the project folder staged instead of the build),
// so does this: the step's checks are what catch those, not an invented error.
//
// State is plain JSON, so a rehearsal can be saved and resumed.
//
// A link's content is a list of block ids. That is all the fidelity the lesson
// needs: provision copies production's blocks and adds its own, a commit copies
// the source's blocks onto the multisig link, and "compatible" means what it
// means in hypercore: the target's blocks are a prefix of the source's.

const HOST = 'linux-x64'
const CWD = '/home/you/pear-pal' // the project folder, as pear's messages show it
const MIN_PEERS = 2

// Errors shaped like pear-errors, so pear's own bail handler words them.
function fail(code) {
  return (message, info) => {
    const err = new Error(message)
    err.code = code
    err.info = info
    err.stack = 'Error: ' + message
    return err
  }
}
const ERR_INVALID_INPUT = fail('ERR_INVALID_INPUT')
const ERR_INVALID_CONFIG = fail('ERR_INVALID_CONFIG')
const ERR_INVALID_PROJECT_DIR = fail('ERR_INVALID_PROJECT_DIR')

// What the CLI sees when the sidecar refuses an operation.
function refused(code, message) {
  const err = new Error(message)
  err.code = 'ERR_OPERATION_FAILED'
  err.info = { code, message }
  return err
}

// hyper-multisig puts its code in front of its message.
function multisigError(code, message) {
  return refused(code, code + ': ' + message)
}

// Real pear would not fail here: it would sit and wait for the network.
class Waiting extends Error {
  constructor(message) {
    super(message)
    this.waiting = true
  }
}

class World {
  constructor(state = World.fresh()) {
    this.state = state
  }

  static fresh({ seed = 'pear-pal' } = {}) {
    const state = {
      seed,
      n: 0,
      host: HOST,
      pkg: {
        name: 'pear-pal',
        version: '1.0.0',
        description: 'A small app to practise releases on',
        bin: 'bin.js',
        upgrade: 'pear://<YOUR_KEY_HERE>'
      },
      config: null, // pear.json, as an object
      files: {}, // anything saved with `> file`
      builds: {}, // dir → { name, version, upgrade }
      links: {}, // key → link
      order: [], // link keys, oldest first
      keys: {}, // name → { publicKey, check }: the password itself is never kept
      requests: {}, // request string → what it asks for
      responses: {}, // response string → who signed what
      installed: null, // a user's copy of the app
      peers: [],
      events: []
    }
    for (const name of ['seeder-1', 'seeder-2']) {
      state.peers.push({ name, key: fake.key(seed + ':peer:' + name) })
    }
    return state
  }

  // ── small things ────────────────────────────────────────────────────────

  _mint(label) {
    return fake.key(this.state.seed + ':' + this.state.n++ + ':' + label)
  }

  _event(type, data = {}) {
    this.state.events.push({ type, ...data })
  }

  // pear's lib/link.js: a pear:// link with a drive key, or it throws.
  parse(text, name = 'pear link') {
    const bad = () => ERR_INVALID_INPUT(`A valid ${name} must be specified.`)
    if (typeof text !== 'string') throw bad()
    const m = /^pear:\/\/([^/?#]+)(\/[^?#]*)?$/.exec(text.trim())
    if (!m) throw bad()
    const parts = m[1].split('.')
    const pathname = m[2] || ''
    if (parts.length === 1) {
      if (!fake.isKey(parts[0])) throw bad()
      return { key: parts[0], fork: null, length: null, hash: null, pathname }
    }
    if (parts.length !== 3 && parts.length !== 4) throw bad()
    const [fork, length, key, hash = null] = parts
    if (!/^\d+$/.test(fork) || !/^\d+$/.test(length) || !fake.isKey(key)) throw bad()
    return { key, fork: Number(fork), length: Number(length), hash, pathname }
  }

  link(key) {
    return this.state.links[key] || null
  }

  href(link) {
    return 'pear://' + (typeof link === 'string' ? link : link.key)
  }

  verlink(link, length = link.length) {
    return `pear://0.${length}.${link.key}`
  }

  hashOf(link, length = link.length) {
    return fake.key('tree:' + link.blocks.slice(0, length).join(','))
  }

  hashlink(link, length = link.length) {
    return `pear://0.${length}.${link.key}.${this.hashOf(link, length)}`
  }

  // The release a reader sees at `length`: the newest one staged at or below it.
  releaseAt(link, length = link.length) {
    let found = null
    for (const release of link.releases) if (release.length <= length) found = release
    return found
  }

  _addLink(key, kind) {
    const link = {
      key,
      kind, // 'plain' (a key on this machine) or 'multisig' (the quorum's)
      writable: kind === 'plain',
      length: 0,
      blocks: [],
      releases: [],
      peers: null, // what the two remote seeders hold: null = they never saw it
      config: null
    }
    this.state.links[key] = link
    this.state.order.push(key)
    return link
  }

  _append(link, count) {
    for (let i = 0; i < count; i++) {
      link.blocks.push(link.key.slice(0, 6) + ':' + link.blocks.length)
    }
    link.length = link.blocks.length
  }

  // ── the project folder ──────────────────────────────────────────────────

  readFile(name) {
    const file = clean(name)
    if (file === 'package.json') return JSON.stringify(this.state.pkg, null, 2)
    if (file === 'pear.json') {
      return this.state.config === null ? null : JSON.stringify(this.state.config, null, 2)
    }
    return Object.hasOwn(this.state.files, file) ? this.state.files[file] : null
  }

  // `redirect`: written by the shell's `> file`.
  writeFile(name, text, { redirect = false } = {}) {
    const file = clean(name)
    if (file === 'package.json' || file === 'pear.json') {
      throw new Error(`${file} is not written this way here`)
    }
    this.state.files[file] = text
    if (redirect) this._event('file', { file: name })
  }

  removeFile(name) {
    const file = clean(name)
    if (!Object.hasOwn(this.state.files, file)) return false
    delete this.state.files[file]
    return true
  }

  // Every file there is, by path from the project folder: the project's own,
  // and what pear make wrote for each build. pear make puts the app in
  // <dir>/by-arch/<host>/app/<name>, and a package.json in <dir> unless <dir>
  // is the project folder, which has one (pear 3.8.1, sidecar/ops/make.js).
  paths() {
    const out = ['bin.js', 'package.json', ...Object.keys(this.state.files)]
    if (this.state.config !== null) out.push('pear.json')
    for (const [dir, build] of Object.entries(this.state.builds)) {
      const top = dir === '.' ? '' : dir + '/'
      if (top) out.push(top + 'package.json')
      out.push(`${top}by-arch/${this.state.host}/app/${build.name}`)
    }
    return out
  }

  // What `ls <dir>` shows, folders ending in /; null when there is no such
  // file or folder.
  listDir(dir = '.') {
    const folder = clean(dir)
    const paths = this.paths()
    if (paths.includes(folder)) return [folder]
    const prefix = folder === '.' ? '' : folder + '/'
    const names = new Set()
    for (const path of paths) {
      if (!path.startsWith(prefix) || (!prefix && path.startsWith('/'))) continue
      const rest = path.slice(prefix.length)
      const slash = rest.indexOf('/')
      names.add(slash === -1 ? rest : rest.slice(0, slash + 1))
    }
    return names.size ? [...names].sort() : null
  }

  listFiles() {
    return this.listDir('.')
  }

  // Where `dir` is, next to the builds: inside one's by-arch (the app, with
  // no package.json beside it), holding one (a parent folder), or neither.
  // → { build: dir, inside: bool } | null
  nearBuild(dir) {
    const folder = clean(dir)
    for (const build of Object.keys(this.state.builds)) {
      const arch = (build === '.' ? '' : build + '/') + 'by-arch'
      if (folder === arch || folder.startsWith(arch + '/')) return { build, inside: true }
      if (build.startsWith(folder + '/')) return { build, inside: false }
    }
    return null
  }

  setPkg(field, value) {
    this.state.pkg[field] = value
    this._event('pkg', { field, value })
  }

  bump(kind) {
    const v = semver(this.state.pkg.version)
    if (!v) throw new Error('Invalid version: ' + this.state.pkg.version)
    let next
    if (kind === 'major') next = [v.major + 1, 0, 0]
    else if (kind === 'minor') next = [v.major, v.minor + 1, 0]
    else if (kind === 'patch') {
      next = v.pre ? [v.major, v.minor, v.patch] : [v.major, v.minor, v.patch + 1]
    } else if (semver(kind)) next = null
    else throw new Error('Invalid version: ' + kind)
    const version = next ? next.join('.') : kind
    this.setPkg('version', version)
    return version
  }

  setConfig(config) {
    this.state.config = config
    this._event('config')
  }

  // ── pear touch ──────────────────────────────────────────────────────────

  touch() {
    const link = this._addLink(this._mint('link'), 'plain')
    this._event('touch', { key: link.key })
    return link
  }

  // ── pear make ───────────────────────────────────────────────────────────
  // The build keeps the package.json it was made from. Changing `upgrade` or
  // `version` afterwards changes nothing in it: make again.

  make({ dir = '.', name } = {}) {
    const pkg = this.state.pkg
    if (!pkg.bin) throw ERR_INVALID_INPUT('bin field not found in package.json')
    const out = clean(dir)
    const build = {
      name: name || pkg.productName || pkg.name || 'App',
      version: pkg.version,
      upgrade: pkg.upgrade
    }
    this.state.builds[out] = build
    this._event('make', { dir: out, version: build.version, upgrade: build.upgrade })
    return { dir: out, ...build }
  }

  // ── pear stage ──────────────────────────────────────────────────────────

  // Is there a package.json in that folder? The project folder has one, and
  // so does every folder pear make wrote.
  hasPackage(dir = '.') {
    const folder = clean(dir)
    return folder === '.' || !!this.state.builds[folder]
  }

  // The folder, as pear shows it: resolved.
  resolve(dir = '.') {
    const folder = clean(dir)
    return folder.startsWith('/') ? folder : folder === '.' ? CWD : CWD + '/' + folder
  }

  stage(text, dir = '.', { dryRun = false } = {}) {
    const parsed = this.parse(text)
    const folder = clean(dir)
    const build = this.state.builds[folder] || null
    const isProject = folder === '.'
    if (!build && !isProject) {
      throw ERR_INVALID_PROJECT_DIR(
        `package.json not found in ${this.resolve(dir)}. Pass --skip-package-json to stage without one`
      )
    }
    const link = this.link(parsed.key)
    // Staging the project folder is accepted, as it is by pear: it publishes
    // the source and no build for anyone to install.
    const content = build
      ? { version: build.version, upgrade: build.upgrade, name: build.name, targets: true }
      : {
          version: this.state.pkg.version,
          upgrade: this.state.pkg.upgrade,
          name: this.state.pkg.name,
          targets: false
        }
    const before = link ? this.verlink(link) : `pear://0.0.${parsed.key}`
    const current = link ? link.length : 0
    if (!link || !link.writable) {
      if (dryRun) return { link: this.href(parsed.key), before, current, dryRun, changes: 0 }
      throw refused('SESSION_NOT_WRITABLE', 'Session is not writable')
    }

    const last = this.releaseAt(link)
    const changed = !last || !sameContent(last, content)
    const changes = !changed ? 0 : last ? 2 : 6
    const result = {
      link: this.href(link),
      before,
      current,
      dryRun,
      changes,
      name: content.name,
      version: content.version,
      targets: content.targets
    }
    if (dryRun) return result

    if (changes > 0) {
      this._append(link, changes)
      link.releases.push({ length: link.length, ...content })
    }
    this._event('stage', {
      key: link.key,
      length: link.length,
      version: content.version,
      upgrade: content.upgrade,
      targets: content.targets
    })
    this.settle()
    return { ...result, targets: content.targets, length: link.length, after: this.verlink(link) }
  }

  // ── pear seed ───────────────────────────────────────────────────────────
  // While you seed, the two remote seeders copy what you have, and keep it.
  // A later stage or provision reaches them only when you seed again.

  seedStart(text, { untilSync = null } = {}) {
    const parsed = this.parse(text)
    for (const key of untilSync || []) {
      if (!fake.isKey(key)) {
        throw ERR_INVALID_INPUT('--until-sync <key> must supply a valid z32 key')
      }
    }
    const link = this.link(parsed.key)
    const release = link ? this.releaseAt(link) : null
    return {
      known: !!link,
      key: parsed.key,
      link: this.href(parsed.key),
      verlink: link ? this.verlink(link) : null,
      length: link ? link.length : 0,
      app: release ? `${release.name}@${release.version}` : null,
      peers: this.state.peers.slice(),
      waitFor: untilSync
    }
  }

  // The seeders have joined and copied everything.
  seedSynced(key) {
    const link = this.link(key)
    if (!link) return false
    link.peers = { length: link.length }
    this._event('seed', { key, length: link.length })
    this.settle()
    return true
  }

  // ── pear install ────────────────────────────────────────────────────────

  install(text) {
    const parsed = this.parse(text)
    const link = this.link(parsed.key)
    if (!link || link.peers === null) {
      throw new Waiting(
        'Nobody on the network is serving that link. Real pear gives up after its timeout (30 s).'
      )
    }
    const release = this.releaseAt(link, link.peers.length)
    if (!release) throw new Waiting('The peers serving that link have nothing on it yet.')
    if (!release.targets) {
      throw new Waiting(
        `That release has no build for ${this.state.host}: the project folder was staged, not the output of pear make.`
      )
    }
    this.state.installed = {
      name: release.name,
      version: release.version,
      follows: release.upgrade,
      from: link.key,
      path: [{ version: release.version, via: link.key }]
    }
    this._event('install', { key: link.key, version: release.version })
    this.settle()
    return this.state.installed
  }

  // An installed copy follows the `upgrade` link built into it. When the peers
  // on that link serve a higher version, it takes it, and from then on follows
  // whatever link that build carries.
  settle() {
    const copy = this.state.installed
    if (!copy) return
    for (let hops = 0; hops < 8; hops++) {
      let parsed
      try {
        parsed = this.parse(copy.follows)
      } catch {
        return
      }
      const link = this.link(parsed.key)
      if (!link || link.peers === null) return
      const release = this.releaseAt(link, link.peers.length)
      if (!release || !release.targets) return
      if (compare(release.version, copy.version) <= 0) return
      const from = copy.version
      copy.version = release.version
      copy.follows = release.upgrade
      copy.path.push({ version: release.version, via: link.key })
      this._event('update', { from, to: release.version, via: link.key, follows: release.upgrade })
    }
  }

  // ── pear multisig keys ──────────────────────────────────────────────────

  keyName(name = 'default') {
    if (!/^[\w-]+$/.test(name)) {
      throw ERR_INVALID_INPUT(
        'Key name must contain only letters, numbers, hyphens, or underscores'
      )
    }
    return name
  }

  key(name) {
    return this.state.keys[name] || null
  }

  keyPaths(name) {
    return { pub: `~/.pear/${name}.public`, prv: `~/.pear/${name}` }
  }

  createKey(name, password) {
    const publicKey = fake.key(this.state.seed + ':key:' + name)
    this.state.keys[name] = { publicKey, check: passwordCheck(name, password) }
    this._event('key', { name, publicKey })
    return this.state.keys[name]
  }

  removeKey(name) {
    if (!this.key(name)) throw ERR_INVALID_INPUT(`Key "${name}" not found`)
    delete this.state.keys[name]
    this._event('key-removed', { name })
  }

  // ── pear.json and pear multisig link ────────────────────────────────────

  // The checks the CLI makes on pear.json, then the ones the sidecar makes.
  multisigConfig(file = 'pear.json') {
    const name = clean(file)
    // pear resolves the path before it reads, and words its errors with it.
    const shown = name.startsWith('/') ? name : CWD + '/' + name
    if (name !== 'pear.json' || this.state.config === null) {
      throw ERR_INVALID_INPUT(`ENOENT: no such file or directory, open '${shown}'`)
    }
    const config = this.state.config
    if (!config.multisig) throw ERR_INVALID_CONFIG('multisig field required in ' + shown)
    const { publicKeys, quorum, namespace } = config.multisig
    if (!publicKeys) throw ERR_INVALID_CONFIG('multisig.publicKeys field required in ' + shown)
    if (!quorum) throw ERR_INVALID_CONFIG('multisig.quorum field required in ' + shown)
    if (!namespace) throw ERR_INVALID_CONFIG('multisig.namespace field required in ' + shown)
    if (!Array.isArray(publicKeys) || publicKeys.length === 0) {
      throw refused('ERR_INVALID_INPUT', 'publicKeys array required')
    }
    for (const key of publicKeys) {
      if (!fake.isKey(key)) {
        throw refused('ERR_INVALID_INPUT', 'Invalid publicKeys signing key: ' + key)
      }
    }
    return { publicKeys, quorum: Number(quorum), namespace }
  }

  // The link is derived from the keys (in order), the namespace and the
  // quorum, and from nothing else. Change any of them and it is another link.
  multisigKey(config) {
    return fake.key(
      'multisig:' + JSON.stringify([config.publicKeys, config.namespace, config.quorum])
    )
  }

  multisigLink(file) {
    const config = this.multisigConfig(file)
    const key = this.multisigKey(config)
    let link = this.link(key)
    if (!link) {
      link = this._addLink(key, 'multisig')
      link.config = config
    }
    this._event('multisig-link', { key })
    return link
  }

  // ── pear provision ──────────────────────────────────────────────────────
  // Copy production's blocks onto the target, then put the source release on
  // top. The target is then a continuation of production, which is what lets a
  // commit move it onto the multisig link.

  provision(sourceText, targetText, productionText, { dryRun = false } = {}) {
    const source = this.parse(sourceText, '<source-verlink>')
    const target = dryRun && !targetText ? null : this.parse(targetText, '<target-link>')
    const production = this.parse(productionText, '<production-verlink>')
    if (source.length === null) throw refused('ERR_INVALID_LINK', 'sourceVerlink must be versioned')
    if (production.length === null) {
      throw refused('ERR_INVALID_LINK', 'productionVerlink must be versioned')
    }

    const from = this.link(source.key)
    if (!from || from.length < source.length || source.length === 0) {
      throw new Waiting(
        !from
          ? 'Nothing answers for that source link. Real pear waits here.'
          : `The source link is at length ${from.length}, not ${source.length}. Real pear waits here for the rest.`
      )
    }
    const prod = this.link(production.key)
    if (!prod && production.length !== 0) {
      throw new Waiting('Nothing answers for that production link. Real pear waits here.')
    }
    const release = this.releaseAt(from, source.length)
    const v = semver(release.version)
    if (!v || v.pre) throw refused('ERR_INVALID_MANIFEST', 'Source has non-production SemVer')

    const to = target ? this.link(target.key) : null
    if (!dryRun && (!to || !to.writable)) {
      throw refused('SESSION_NOT_WRITABLE', 'Session is not writable')
    }

    // pear ignores the length in the production verlink: it copies production
    // at whatever length this machine holds.
    const prodBlocks = prod ? prod.blocks : []
    const blocks = to ? to.blocks.slice() : []
    const synced = Math.max(0, prodBlocks.length - blocks.length)
    for (let i = blocks.length; i < prodBlocks.length; i++) blocks.push(prodBlocks[i])
    const last = to ? this.releaseAt(to) : null
    const changes = last && sameContent(last, release) ? 0 : 5
    const result = {
      dryRun,
      synced,
      productionLength: prodBlocks.length,
      changes,
      version: release.version
    }
    if (dryRun) return result

    const had = to.length
    to.blocks = blocks
    to.length = blocks.length
    // What production carried comes along with its blocks.
    for (const r of prod ? prod.releases : []) {
      if (r.length > had && r.length <= to.length) to.releases.push(content(r))
    }
    if (changes > 0) {
      this._append(to, changes)
      to.releases.push({ ...content(release), length: to.length })
    }
    this._event('provision', {
      source: from.key,
      sourceLength: source.length,
      target: to.key,
      length: to.length,
      production: production.key,
      version: release.version,
      upgrade: release.upgrade
    })
    this.settle()
    return {
      ...result,
      link: this.href(to),
      length: to.length,
      verlink: this.verlink(to),
      hashlink: this.hashlink(to)
    }
  }

  // ── pear multisig request ───────────────────────────────────────────────

  // hyper-multisig's verifyCoreRequestable.
  _requestable(link, length) {
    if (length > link.length) {
      throw multisigError(
        'SOURCE_CORE_TOO_SMALL',
        ` Source core is smaller than the requested length of ${length}`
      )
    }
    const peers = link.peers === null ? 0 : MIN_PEERS
    if (peers < MIN_PEERS) {
      throw multisigError(
        'SOURCE_CORE_INSUFFICIENT_PEERS',
        `Source core is not well seeded (${peers}/${MIN_PEERS} peers)`
      )
    }
    const full = link.peers.length === link.length ? MIN_PEERS : 0
    if (full < MIN_PEERS) {
      throw multisigError(
        'SOURCE_CORE_NOT_FULLY_SEEDED',
        ` Source core is not yet fully downloaded by sufficient seeders (${full}/${MIN_PEERS})`
      )
    }
  }

  request(verlinkText, { file, force = false } = {}) {
    const config = this.multisigConfig(file)
    const parsed = this.parse(verlinkText)
    if (parsed.length === null) {
      throw refused('ERR_INVALID_LINK', 'A valid versioned source link must be specified')
    }
    const link = this.link(parsed.key)
    if (!link) throw new Waiting('Nothing answers for that link. Real pear waits here.')
    if (!force) this._requestable(link, parsed.length)
    else if (parsed.length > link.length) {
      throw multisigError(
        'SOURCE_CORE_TOO_SMALL',
        ` Source core is smaller than the requested length of ${parsed.length}`
      )
    }

    const multisig = this.multisigKey(config)
    const hash = this.hashOf(link, parsed.length)
    const request = fake.z32(`request:${link.key}:${parsed.length}:${hash}:${multisig}`, 120)
    const release = this.releaseAt(link, parsed.length)
    this.state.requests[request] = {
      source: link.key,
      length: parsed.length,
      hash,
      multisig,
      version: release ? release.version : null
    }
    this._event('request', { request, source: link.key, length: parsed.length, multisig, force })
    return { request }
  }

  // ── pear multisig sign ──────────────────────────────────────────────────

  // The checks sign makes before it asks for the password.
  signer(requestText, nameText) {
    if (!requestText) throw ERR_INVALID_INPUT('request argument required')
    if (!this.state.requests[requestText]) {
      throw ERR_INVALID_INPUT('Invalid request: ' + requestText)
    }
    const name = this.keyName(nameText)
    if (!this.key(name)) throw ERR_INVALID_INPUT(`No private key found for "${name}"`)
    return name
  }

  // Signing is deterministic: the same key over the same request always gives
  // the same response. sign does not look at what the request is for.
  sign(requestText, name, password) {
    const key = this.key(name)
    if (!password) throw ERR_INVALID_INPUT('password required')
    if (!passwordMatches(name, password, key.check)) throw new Error('Key decryption failed')
    const response = fake.z32(`response:${requestText}:${key.publicKey}`, 88)
    this.state.responses[response] = { request: requestText, publicKey: key.publicKey, name }
    this._event('sign', { request: requestText, name, response })
    return { response, at: this.keyPaths(name) }
  }

  // ── pear multisig verify and commit ─────────────────────────────────────

  // hyper-multisig's verifyCoreCommittable, then the count of signatures.
  _committable(sourceText, requestText, responses, { file, forceDangerous = false } = {}) {
    const req = this.state.requests[requestText]
    if (!req) throw ERR_INVALID_INPUT('Invalid request: ' + requestText)
    for (const response of responses) {
      if (!this.state.responses[response]) throw ERR_INVALID_INPUT('Invalid response: ' + response)
    }
    const config = this.multisigConfig(file)
    const parsed = this.parse(sourceText, 'source link')
    const source = this.link(parsed.key)
    if (!source) throw new Waiting('Nothing answers for that source link. Real pear waits here.')
    const key = this.multisigKey(config)
    const target = this.link(key) || { key, length: 0, blocks: [], peers: null, releases: [] }
    const firstCommit = target.length === 0

    if (req.length > source.length) {
      throw multisigError(
        'SOURCE_CORE_TOO_SMALL',
        ` Source core is smaller than the requested length of ${req.length}`
      )
    }
    if (
      req.source !== source.key ||
      req.multisig !== key ||
      this.hashOf(source, req.length) !== req.hash
    ) {
      throw multisigError('SRC_KEY_MISMATCH', ' Mismatch between request srcKey and config srcKey')
    }
    if (target.length > source.length) {
      throw multisigError(
        'TARGET_CORE_TOO_BIG',
        'The target core already has higher length than the source core. Committing this signing request will most likely corrupt your core'
      )
    }
    if (!forceDangerous) {
      this._requestable(source, req.length)
      // No checks on the target if it is the first commit.
      if (!firstCommit) {
        const peers = target.peers === null ? 0 : MIN_PEERS
        if (peers < MIN_PEERS) {
          throw multisigError(
            'TARGET_CORE_INSUFFICIENT_PEERS',
            ` Target core is not well seeded (${peers}/${MIN_PEERS} peers)`
          )
        }
        if (!target.blocks.every((block, i) => source.blocks[i] === block)) {
          throw multisigError(
            'INCOMPATIBLE_SOURCE_AND_TARGET',
            ' Target core contains different data from the source core. Committing this signing request will corrupt your core.'
          )
        }
        const full = target.peers.length === target.length ? MIN_PEERS : 0
        if (full < MIN_PEERS) {
          throw multisigError(
            'TARGET_CORE_NOT_FULLY_SEEDED',
            ` Target core is not yet fully downloaded by sufficient seeders (${full}/${MIN_PEERS})`
          )
        }
      }
    }

    const signers = new Set()
    for (const text of responses) {
      const response = this.state.responses[text]
      if (response.request !== requestText) {
        throw refused('ERR_INTERNAL_ERROR', 'Signature was not made over this request')
      }
      if (!config.publicKeys.includes(response.publicKey)) {
        throw refused('ERR_INTERNAL_ERROR', 'Public key does not match')
      }
      signers.add(response.publicKey)
    }
    return { req, config, source, key, firstCommit, obtained: signers.size }
  }

  _result(source, req, key, length) {
    return {
      db: {
        destCore: { length, fork: 0 },
        batch: { length: req.length, treeHash: req.hash },
        srcCore: { length: req.length, key: source.key }
      }
    }
  }

  // Check a request and its responses, and report what a commit would do.
  verify(sourceText, requestText, responses = [], opts = {}) {
    const c = this._committable(sourceText, requestText, responses, opts)
    const target = this.link(c.key)
    this._event('verify', {
      request: requestText,
      responses: responses.length,
      quorum: c.obtained,
      needed: c.config.quorum,
      force: !!opts.forceDangerous
    })
    return {
      dryRun: true,
      firstCommit: c.firstCommit,
      sourceKey: c.source.key,
      key: c.key,
      link: this.href(c.key),
      // A dry run leaves the link where it is: 0 before the first commit.
      verlink: `pear://0.${target ? target.length : 0}.${c.key}`,
      quorum: { total: c.obtained, amount: c.config.quorum },
      result: this._result(c.source, c.req, c.key, target ? target.length : 0)
    }
  }

  // Write the release to the multisig link. It is then on this machine only:
  // `reach` says whether the remote seeders follow the link and so have it too.
  commit(sourceText, requestText, responses = [], opts = {}) {
    const c = this._committable(sourceText, requestText, responses, opts)
    if (c.obtained < c.config.quorum) {
      throw refused('ERR_INTERNAL_ERROR', `Insufficient quorum: ${c.obtained} / ${c.config.quorum}`)
    }
    let target = this.link(c.key)
    if (!target) {
      target = this._addLink(c.key, 'multisig')
      target.config = c.config
    }
    target.blocks = c.source.blocks.slice(0, c.req.length)
    target.length = target.blocks.length
    target.releases = c.source.releases.filter((r) => r.length <= c.req.length).map(content)
    const release = this.releaseAt(target)
    const followed = target.peers !== null
    if (followed) target.peers = { length: target.length }
    this._event('commit', {
      request: requestText,
      source: c.source.key,
      key: c.key,
      length: target.length,
      version: release ? release.version : null,
      upgrade: release ? release.upgrade : null,
      firstCommit: c.firstCommit,
      seeded: followed,
      force: !!opts.forceDangerous
    })
    this.settle()
    return {
      dryRun: false,
      firstCommit: c.firstCommit,
      sourceKey: c.source.key,
      key: c.key,
      link: this.href(c.key),
      verlink: this.verlink(target),
      quorum: { total: c.obtained, amount: c.config.quorum },
      result: this._result(c.source, c.req, c.key, target.length),
      reach: followed
    }
  }

  // ctrl+c while a commit was waiting for seeders.
  aborted(key) {
    this._event('commit-aborted', { key })
  }

  // ── pear info ───────────────────────────────────────────────────────────

  info(text) {
    const parsed = this.parse(text)
    const link = this.link(parsed.key)
    if (!link) throw new Waiting('Nothing answers for that link. Real pear waits at "loading...".')
    const length = parsed.length === null ? link.length : Math.min(parsed.length, link.length)
    const release = this.releaseAt(link, length)
    this._event('info', { key: link.key, length })
    return {
      link: this.href(link),
      empty: length === 0 || !release,
      verlink: this.verlink(link, length),
      name: release ? release.name : null,
      version: release ? release.version : null,
      upgrade: release ? release.upgrade : null,
      targets: release && release.targets ? [this.state.host] : [],
      writable: link.writable,
      key: link.key,
      length,
      discovery: fake.key('discovery:' + link.key),
      multisig: link.kind === 'multisig' ? link.config : null
    }
  }

  // ── what a goal or a completion can ask ─────────────────────────────────

  links() {
    return this.state.order.map((key) => this.state.links[key])
  }

  events(type) {
    return type ? this.state.events.filter((e) => e.type === type) : this.state.events
  }

  seeded(link) {
    return !!link && link.peers !== null && link.peers.length === link.length
  }
}

// ── helpers ───────────────────────────────────────────────────────────────

// Enough to tell the right password from a wrong one, and not to get it back.
// A learner may type a password they use for real at a prompt that looks just
// like pear's, and the rehearsal is saved to disk: so a salted PBKDF2 digest,
// never the password.
function passwordCheck(name, password, salt = crypto.randomBytes(16).toString('hex')) {
  const digest = crypto.pbkdf2Sync(String(password), salt + ':' + name, 100000, 32, 'sha256')
  return salt + ':' + digest.toString('hex')
}

function passwordMatches(name, password, check) {
  const [salt] = String(check).split(':')
  const want = Buffer.from(check)
  const got = Buffer.from(passwordCheck(name, password, salt))
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

function clean(name) {
  let s = String(name || '.').trim()
  while (s.startsWith('./')) s = s.slice(2)
  while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1)
  return s || '.'
}

function content(release) {
  return {
    length: release.length,
    version: release.version,
    upgrade: release.upgrade,
    name: release.name,
    targets: release.targets
  }
}

function sameContent(a, b) {
  return (
    a.version === b.version &&
    a.upgrade === b.upgrade &&
    a.name === b.name &&
    a.targets === b.targets
  )
}

function semver(text) {
  const m = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(String(text))
  if (!m) return null
  return { major: +m[1], minor: +m[2], patch: +m[3], pre: m[4] || null }
}

function compare(a, b) {
  const x = semver(a)
  const y = semver(b)
  if (!x || !y) return 0
  for (const part of ['major', 'minor', 'patch']) {
    if (x[part] !== y[part]) return x[part] < y[part] ? -1 : 1
  }
  if (x.pre === y.pre) return 0
  if (x.pre === null) return 1
  if (y.pre === null) return -1
  return x.pre < y.pre ? -1 : 1
}

module.exports = { World, Waiting, semver, compare, clean, HOST, CWD, MIN_PEERS }
