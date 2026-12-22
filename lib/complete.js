const { text } = require('bare-rehearsal')
const { facts } = require('./course')

// What tab offers, by kind. Links, requests and responses are fifty to a
// hundred characters of z-base-32; for real you would copy and paste them.
// Here tab offers the ones that exist, of the kind pear wants in that place
// (see `kinds` in programs.js), each with a note saying what it is.

// The files tab offers after cat, rm or an editor.
function files(world) {
  return world
    .listFiles()
    .filter((name) => !name.endsWith('/') && name !== 'bin.js')
    .map((value) => ({ value }))
}

// What each link is, in words. Newest first, since that is the one wanted.
function roles(world) {
  const f = facts(world)
  const targets = new Set(world.events('provision').map((e) => e.target))
  return world
    .links()
    .map((link, i) => {
      let role = 'a link'
      if (link.kind === 'multisig') {
        role = f.m && f.m.key === link.key ? 'the multisig link' : 'a multisig link'
      } else if (f.old === link) {
        role = f.m && f.copy ? 'the old link, the one users follow' : 'your release link'
      } else if (targets.has(link.key)) role = 'the provisioned link'
      else if (link.length === 0) role = 'a new, empty link'
      else role = 'a stage link'
      return { link, role, n: i }
    })
    .reverse()
}

function values(world, kind) {
  if (kind === 'link') {
    return roles(world).map(({ link, role }) => ({ value: world.href(link), note: role }))
  }
  if (kind === 'verlink') {
    return roles(world).map(({ link, role }) => ({
      value: world.verlink(link),
      note: `${role}, at length ${link.length}`
    }))
  }
  if (kind === 'request') {
    return world
      .events('request')
      .map((e) => ({
        value: e.request,
        note:
          `the request for length ${e.length} of ${text.short(e.source)}` +
          (e.force ? ' (forced)' : '')
      }))
      .reverse()
  }
  if (kind === 'response') {
    const last = world.events('request').pop()
    return world
      .events('sign')
      .filter((e) => !last || e.request === last.request)
      .map((e) => ({ value: e.response, note: `${e.name}'s response` }))
  }
  if (kind === 'dir') {
    const builds = Object.keys(world.state.builds).filter((dir) => dir !== '.')
    const inProject = Object.hasOwn(world.state.builds, '.')
    return [...builds, '.'].map((value) => ({
      value,
      note:
        value !== '.'
          ? 'a folder pear make wrote'
          : inProject
            ? 'the project folder, with the build pear make wrote into it'
            : 'the project folder (the source, not a build)'
    }))
  }
  if (kind === 'key') {
    const have = Object.keys(world.state.keys)
    return have.map((value) => ({ value, note: 'a signing key on this machine' }))
  }
  if (kind === 'seeder') {
    return world.state.peers.map((p) => ({ value: p.key, note: p.name }))
  }
  return []
}

module.exports = { values, files, roles }
