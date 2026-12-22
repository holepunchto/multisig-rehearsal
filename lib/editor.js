const { text } = require('bare-rehearsal')
const { bold, dim, reverse, green, gray, short, wrap } = text

// A stand-in for your editor, for the one file the migration has you write.
//
// pear.json's multisig block is three things: the signers' public keys in an
// order, a namespace, a quorum. Typing fifty-two character keys teaches
// nothing, so the keys on this machine are offered to pick from; the order
// they are picked in is the order they are written. The file that would be
// saved is shown as it changes.

class Editor {
  constructor(world) {
    this.world = world
    const current = (world.state.config && world.state.config.multisig) || {}
    const have = Object.entries(world.state.keys).map(([name, key]) => ({
      name,
      publicKey: key.publicKey
    }))
    this.keys = have
    // Picked keys, in order. Keys in the file that this machine has no name
    // for (another signer's, pasted in) are kept as they are.
    this.picked = Array.isArray(current.publicKeys) ? current.publicKeys.slice() : []
    this.namespace = typeof current.namespace === 'string' ? current.namespace : ''
    this.quorum = Number(current.quorum) || 0
    this.field = have.length > 0 ? 0 : have.length // keys…, then namespace, then quorum
  }

  get fields() {
    return this.keys.length + 2
  }

  value() {
    return { multisig: { publicKeys: this.picked, namespace: this.namespace, quorum: this.quorum } }
  }

  // → 'save', 'cancel' or null
  update(msg) {
    if (msg.type !== 'key') return null
    // A lone escape arrives marked as alt, half a second after the key.
    if (msg.name === 'escape' || msg.is('ctrl+c')) return 'cancel'
    if (msg.is('ctrl+s') || msg.is('ctrl+o') || msg.is('ctrl+x')) return 'save'
    if (msg.is('up') || msg.is('shift+tab')) {
      this.field = (this.field + this.fields - 1) % this.fields
    } else if (msg.is('down') || msg.is('tab')) this.field = (this.field + 1) % this.fields
    else if (msg.is('enter')) {
      if (this.field === this.fields - 1) return 'save'
      this.field++
    } else if (this.field < this.keys.length) {
      if (msg.is('space') || msg.sequence === ' ' || msg.sequence === 'x') {
        this.toggle(this.keys[this.field].publicKey)
      }
    } else if (this.field === this.keys.length) {
      if (msg.is('backspace')) this.namespace = this.namespace.slice(0, -1)
      else if (printable(msg) && /^[\w./@-]$/.test(msg.sequence)) this.namespace += msg.sequence
    } else {
      const max = Math.max(this.picked.length, 1)
      if (msg.is('left') || msg.sequence === '-') this.quorum = Math.max(0, this.quorum - 1)
      else if (msg.is('right') || msg.sequence === '+') this.quorum = Math.min(max, this.quorum + 1)
      else if (/^[0-9]$/.test(msg.sequence || '')) this.quorum = Number(msg.sequence)
      else if (msg.is('backspace')) this.quorum = 0
    }
    return null
  }

  toggle(publicKey) {
    const at = this.picked.indexOf(publicKey)
    if (at === -1) this.picked.push(publicKey)
    else this.picked.splice(at, 1)
  }

  // → rows, at most `height` of them. The fields always show; the preview of
  // the file gives way when the screen is short.
  view(width, height = Infinity) {
    const on = (i, text) => (this.field === i ? reverse(text) : text)
    const rows = []
    rows.push(bold(' pear.json') + dim('   a stand-in for your editor'))
    rows.push(
      dim(' ↑/↓ move · enter next, and save from the last · ctrl+s save · esc leave it as it was')
    )
    rows.push('')
    rows.push(
      ' ' + bold('publicKeys') + dim('   space picks a key. The order picked is the order written,')
    )
    rows.push(dim('              and the order is part of the link.'))
    if (this.keys.length === 0) {
      rows.push(dim('   no signing keys on this machine yet: pear multisig keys get <name>'))
    }
    this.keys.forEach((key, i) => {
      const at = this.picked.indexOf(key.publicKey)
      const box = at === -1 ? '[ ]' : `[${at + 1}]`
      rows.push('   ' + on(i, `${box} ${key.name.padEnd(8)}`) + ' ' + gray(key.publicKey))
    })
    const strangers = this.picked.filter((k) => !this.keys.some((key) => key.publicKey === k))
    for (const k of strangers) {
      rows.push(dim(`   [${this.picked.indexOf(k) + 1}] (no key by that name here) ${short(k)}`))
    }
    rows.push('')
    const ns = this.keys.length
    rows.push(
      ' ' +
        bold('namespace ') +
        '   ' +
        on(ns, this.namespace + (this.field === ns ? ' ' : '')) +
        dim(this.namespace ? '' : '   a name for the app, like my-org/pear-pal')
    )
    rows.push(
      ' ' +
        bold('quorum    ') +
        '   ' +
        on(ns + 1, ` ${this.quorum} `) +
        dim(`   how many of the ${this.picked.length || 'picked'} must sign   ←/→ or a digit`)
    )
    rows.push('')
    rows.push(dim(' the file as it would be saved:'))
    const file = []
    for (const line of JSON.stringify(this.value(), null, 2).split('\n')) {
      for (const row of wrap(line, Math.max(20, width - 4))) file.push('   ' + green(row))
    }
    const room = height - rows.length
    if (file.length > room) {
      rows.push(...file.slice(0, Math.max(0, room - 1)))
      if (room > 0) rows.push(dim('   …'))
    } else rows.push(...file)
    return rows.slice(0, height)
  }
}

function printable(msg) {
  const s = msg.sequence
  // eslint-disable-next-line no-control-regex
  return (
    !msg.ctrl && !msg.meta && typeof s === 'string' && s.length > 0 && !/[\x00-\x1f\x7f]/.test(s)
  )
}

module.exports = { Editor, printable }
