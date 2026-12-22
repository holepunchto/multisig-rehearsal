const { text: t } = require('bare-rehearsal')
const { facts } = require('./course')
const { roles } = require('./complete')

// The links, as a table: beside the step on a wide screen, and in full when
// the learner types `links`.

function table(world, w, wide) {
  const rows = []
  const f = facts(world)
  const list = roles(world).reverse()
  const tag = (role) =>
    role
      .replace('the old link, the one users follow', 'old link (users)')
      .replace('your release link', 'release link')
      .replace('the provisioned link', 'provisioned')
      .replace('the multisig link', 'multisig')
      .replace('a multisig link', 'multisig (other)')
      .replace('a new, empty link', 'new, empty')
      .replace('a stage link', 'stage')
  // link · what · length · seeders · carries
  const keyw = wide ? 14 : 8
  const whatw = wide ? 20 : 16
  const head =
    ' ' +
    'link'.padEnd(keyw) +
    'what'.padEnd(whatw) +
    'length'.padStart(6) +
    '  ' +
    'seeders'.padEnd(9) +
    'carries'
  rows.push(t.dim(head))
  if (list.length === 0) rows.push(t.dim(' no links yet'))
  for (const { link, role } of list) {
    const rel = world.releaseAt(link)
    const held =
      link.peers === null
        ? t.dim('none'.padEnd(9))
        : link.peers.length === link.length
          ? t.green('have it'.padEnd(9))
          : t.yellow(('at ' + link.peers.length).padEnd(9))
    let what = tag(role)
    if (link.kind === 'multisig' && link.config) {
      what += ` ${link.config.quorum}/${link.config.publicKeys.length}`
    }
    rows.push(
      ' ' +
        t.cyan((wide ? t.short(link.key, 8, 4) : t.short(link.key, 6, 0)).padEnd(keyw)) +
        what.padEnd(whatw) +
        String(link.length).padStart(6) +
        '  ' +
        held +
        (rel ? rel.version + (rel.targets ? '' : t.yellow(' no build')) : t.dim('nothing'))
    )
  }
  const copy = f.copy
  if (copy) {
    let follows = copy.follows
    try {
      follows = t.short(world.parse(copy.follows).key, wide ? 8 : 6, wide ? 4 : 0)
    } catch {}
    rows.push(
      ` ${t.bold("user's copy")} ${copy.name} ${copy.version}` +
        t.dim(' · follows ') +
        t.cyan(follows)
    )
  } else rows.push(t.dim(" user's copy: not installed yet"))
  return rows.map((row) => (t.width(row) > w ? t.fit(row, w) : row))
}

module.exports = { table }
