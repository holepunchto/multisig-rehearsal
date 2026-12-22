const { World, compare, semver } = require('./world')

// The rehearsal, step by step.
//
// A step is a few sentences on what comes next and why it comes there, and a
// list of goals. A goal is a question asked of the world ("do two seeders hold
// the provisioned link?"), never of what was typed: any command line that gets
// the world there counts. Each goal carries its hints: a nudge, then the
// command itself.
//
// Some mistakes real pear accepts without a word. Those are `slips`: found by
// reading back the order things happened in, and told to the learner in the
// rehearsal's own voice.

// ── what is what ────────────────────────────────────────────────────────────
// Nothing in pear names a link's role. These are worked out from what was done.

function facts(world) {
  const s = world.state
  const href = (link) => (link ? world.href(link) : null)
  const rel = (link) => (link ? world.releaseAt(link) : null)
  const plain = world.links().filter((l) => l.kind === 'plain')
  const linkOf = (text) => {
    try {
      return world.link(world.parse(text).key)
    } catch {
      return null
    }
  }

  // The link the app ships on today: where the user's copy came from, or a
  // link carrying a build that names itself, or the one package.json names.
  const copy = s.installed
  const named = linkOf(s.pkg.upgrade)
  const old =
    (copy && world.link(copy.from)) ||
    plain.find((l) => rel(l) && rel(l).upgrade === href(l)) ||
    (named && named.kind === 'plain' ? named : null) ||
    plain[0] ||
    null

  let config = null
  try {
    config = world.multisigConfig()
  } catch {}
  const mkey = config ? world.multisigKey(config) : null
  const mlink = mkey ? world.link(mkey) : null
  const m = mkey ? { key: mkey, href: 'pear://' + mkey, link: mlink, rel: rel(mlink) } : null
  const quorum = config ? config.quorum : 0

  const commits = m ? world.events('commit').filter((e) => e.key === m.key) : []
  const provisions = world.events('provision')
  const targets = new Set(provisions.map((e) => e.target))

  // The build that matches package.json as it stands.
  const build = Object.entries(s.builds).find(
    ([, b]) => b.version === s.pkg.version && b.upgrade === s.pkg.upgrade
  )
  const dir = build ? build[0] : 'out/make'

  // Where the release in hand is staged, and where it is provisioned.
  const carries = (link) => {
    const r = rel(link)
    return !!r && !!m && r.upgrade === m.href && r.targets && r.version === s.pkg.version
  }
  const stage = plain.find((l) => l !== old && !targets.has(l.key) && carries(l)) || null
  const event = m
    ? provisions
        .filter(
          (e) => e.production === m.key && e.target !== e.source && (!old || e.target !== old.key)
        )
        .pop()
    : null
  const prov = event ? world.link(event.target) : null
  const provisioned =
    !!prov &&
    carries(prov) &&
    // a continuation of what the multisig link holds
    (!m.link || m.link.blocks.every((b, i) => prov.blocks[i] === b))

  // The request for it, and who has signed.
  const asked = provisioned
    ? world
        .events('request')
        .filter(
          (e) =>
            e.source === prov.key && e.length === prov.length && e.multisig === m.key && !e.force
        )
        .pop()
    : null
  const request = asked ? asked.request : null
  const signed = request
    ? world
        .events('sign')
        .filter((e) => e.request === request)
        .filter((e) => config.publicKeys.includes((s.keys[e.name] || {}).publicKey))
    : []
  const responses = [...new Map(signed.map((e) => [e.name, e.response])).values()]
  const verified =
    !!request &&
    world.events('verify').some((e) => e.request === request && e.quorum >= e.needed && !e.force)
  const looked =
    !!request &&
    (world.events('verify').some((e) => e.request === request) ||
      world.events('info').some((e) => e.key === prov.key))

  const empty = plain.filter((l) => l.length === 0 && l !== old)
  // A stage link from an earlier release: the place to stage the next one.
  const reusable =
    plain.find(
      (l) => l !== old && !targets.has(l.key) && l.length > 0 && !!m && rel(l).upgrade === m.href
    ) || null
  const names = Object.keys(s.keys)
  const signers = config
    ? names.filter((n) => config.publicKeys.includes(s.keys[n].publicKey))
    : names

  return {
    world,
    pkg: s.pkg,
    href,
    rel,
    plain,
    old,
    copy,
    config,
    quorum,
    m,
    commits,
    build,
    dir,
    stage,
    prov,
    provisioned,
    request,
    responses,
    verified,
    looked,
    empty,
    reusable,
    names,
    signers,
    unsigned: signers.filter((n) => !signed.some((e) => e.name === n))
  }
}

// ── goals that more than one step asks for ──────────────────────────────────
// A release goes through the quorum the same way every time, so the bridge
// (the first commit) and the routine release (the second) ask the same
// questions. `round` says which commit they lead up to: a goal counts once the
// release in hand is a new one for that round, and for good once that commit
// has happened.

const link = (l, fallback) => (l ? 'pear://' + l.key : fallback)
const ver = (f, l, fallback) => (l ? f.world.verlink(l) : fallback)

function plainVersion(text) {
  const v = semver(text)
  return !!v && !v.pre
}

// The version a release has to beat.
function running(f) {
  let version = '0.0.0'
  const beat = (v) => {
    if (v && compare(v, version) > 0) version = v
  }
  if (f.copy) beat(f.copy.version)
  if (f.old && f.rel(f.old)) beat(f.rel(f.old).version)
  if (f.m && f.m.rel) beat(f.m.rel.version)
  return version
}

function goals(round) {
  const past = (f) => f.commits.length >= round
  const open = (f) =>
    f.commits.length === round - 1 &&
    plainVersion(f.pkg.version) &&
    compare(f.pkg.version, running(f)) > 0
  const when = (test) => (f) => past(f) || (open(f) && test(f))
  const args = (f) =>
    `${ver(f, f.prov, '<provisioned verlink>')} ${f.request || '<request>'} ${f.responses.join(' ') || '<response> <response>'}`

  return {
    version: {
      label: 'the version is higher than the one users run, a plain X.Y.Z',
      test: (f) => past(f) || open(f),
      hint: () => [
        'A copy only takes a release whose version is higher than its own, and provision turns away prerelease versions.',
        'npm version minor'
      ]
    },

    build: {
      label: 'a build made from package.json as it stands now',
      test: when((f) => !!f.build && !!f.m && f.build[1].upgrade === f.m.href),
      hint: () => [
        'pear make reads package.json when it runs. A change made after it is not in the build.',
        'pear make --path out/make'
      ]
    },

    staged: {
      label: 'that build is staged on a link of its own, away from users',
      test: when((f) => !!f.stage),
      hint: (f) => {
        const target = f.reusable || f.empty[0]
        if (!target) return ['It needs a link nobody installs from.', 'pear touch']
        return [
          'Stage the build folder on that link, not on the link users follow.',
          `pear stage ${link(target)} ${f.dir}`
        ]
      }
    },

    // `production` is what the release has to be a continuation of.
    provisioned: (production) => ({
      label: 'it is provisioned onto a release link, with the multisig link as production',
      test: when((f) => f.provisioned),
      hint: (f) => {
        if (!f.stage) return ['Stage the build first: provision copies from a staged link.', null]
        const target = f.prov || f.empty.find((l) => l !== f.stage)
        if (!target) {
          return ['Provision writes to a link too, and not the one it reads from.', 'pear touch']
        }
        return [
          'pear provision <what to release, as a verlink> <where to put it> <what it continues, as a verlink>',
          `pear provision ${ver(f, f.stage)} ${link(target)} ${production(f)}`
        ]
      }
    }),

    seeded: {
      label: 'two seeders hold the provisioned link in full',
      test: when((f) => f.provisioned && f.world.seeded(f.prov)),
      hint: (f) => [
        'Signers and the commit read the release from the network, not from your disk. Nobody can until it is seeded.',
        `pear seed ${link(f.prov, '<provisioned link>')}`
      ]
    },

    requested: {
      label: 'a signing request for the provisioned release',
      test: when((f) => !!f.request),
      hint: (f) => [
        'The request names one exact length of the provisioned link, so it takes a verlink.',
        `pear multisig request ${ver(f, f.prov, '<provisioned verlink>')}`
      ]
    },

    looked: {
      label: 'the request was checked before signing',
      test: when((f) => f.looked),
      hint: (f) => [
        "verify with only the request is the signer's check.",
        `pear multisig verify ${ver(f, f.prov, '<provisioned verlink>')} ${f.request || '<request>'}`
      ]
    },

    signed: {
      label: (f) =>
        past(f)
          ? 'signed by a quorum'
          : `signed by a quorum (${Math.min(f.responses.length, f.quorum)} of ${f.quorum || '?'})`,
      test: when((f) => f.quorum > 0 && f.responses.length >= f.quorum),
      hint: (f) => [
        'Each signer signs the same request with their own key, and sends back a response.',
        `pear multisig sign ${f.request || '<request>'} ${f.unsigned[0] || '<key name>'}`
      ]
    },

    verified: {
      label: 'the request and its responses verified together',
      test: when((f) => f.verified),
      hint: (f) => [
        'verify is commit without the writing: same arguments, and it tells you the quorum.',
        `pear multisig verify ${args(f)}`
      ]
    },

    committed: {
      label: 'the release is committed to the multisig link',
      test: past,
      hint: (f) => [
        'Same arguments as the verify that just passed.',
        `pear multisig commit ${args(f)}`
      ]
    }
  }
}

const bridge = goals(1)
const routine = goals(2)

// ── the steps ───────────────────────────────────────────────────────────────

// Is package.json's version above the one the user first installed?
const raised = (f) => !!f.copy && compare(f.pkg.version, f.copy.path[0].version) > 0

const steps = [
  {
    id: 'touch',
    act: 'One key',
    title: 'A link to release on',
    text: [
      'Before the migration, the thing to migrate: a small app, pear-pal, shipped the ordinary way on a link that one key on one machine can write to.',
      'Every release starts with a link. Make one.'
    ],
    goals: [
      {
        label: 'there is a link to release on',
        test: (f) => f.plain.length > 0,
        hint: () => ['pear has a command that makes a new, empty link and prints it.', 'pear touch']
      }
    ]
  },
  {
    id: 'make',
    act: 'One key',
    title: 'Tell the app where its updates come from',
    text: [
      'An installed app looks for updates on one link: the upgrade field of the package.json it was built from. So the order is fixed: set the field, then build.',
      'Tab completes a link you have seen. `cat package.json` shows the file.'
    ],
    goals: [
      {
        label: "package.json's upgrade field is your link",
        test: (f) => !!f.old && f.pkg.upgrade === f.href(f.old),
        hint: (f) => [
          'npm can set one field of package.json: npm pkg set <field>=<value>',
          `npm pkg set upgrade=${link(f.old, '<link>')}`
        ]
      },
      {
        label: 'a build made after that',
        test: (f) => !!f.old && !!f.build && f.build[1].upgrade === f.href(f.old),
        hint: () => [
          'pear make builds the app. --path says where the build goes.',
          'pear make --path out/make'
        ]
      }
    ]
  },
  {
    id: 'stage',
    act: 'One key',
    title: 'Stage it, seed it',
    text: [
      'stage puts the build on the link: `pear stage <link> <dir>`, the link first, then the folder pear make wrote to. It is then on your disk, under that link, and nowhere else.',
      'seed serves it. In this rehearsal two always-on seeders copy a link while you seed it, and keep what they copied. Stop seeding with ctrl+c once both have synced.'
    ],
    goals: [
      {
        label: 'the build is staged on the link',
        test: (f) =>
          !!f.old &&
          !!f.rel(f.old) &&
          f.rel(f.old).targets &&
          f.rel(f.old).upgrade === f.href(f.old),
        hint: (f) => [
          f.dir === '.'
            ? 'pear stage <link> <dir>. pear make wrote into the project folder (by-arch is in it), so the project folder, ., is the one to stage: it holds package.json and the build.'
            : 'pear stage <link> <dir>. The folder is the one pear make wrote to, not the project folder.',
          `pear stage ${link(f.old, '<link>')} ${f.dir}`
        ]
      },
      {
        label: 'two seeders hold all of it',
        test: (f) => !!f.old && f.old.length > 0 && f.world.seeded(f.old),
        hint: (f) => ['Nobody can fetch what nobody serves.', `pear seed ${link(f.old, '<link>')}`]
      }
    ]
  },
  {
    id: 'install',
    act: 'One key',
    title: 'A user installs it',
    text: [
      'Now be a user for one command. Their copy is the one the whole migration is for: it follows the link built into it, and has to end up following the multisig link without them doing anything.',
      "`links` shows every link and the user's copy at any time."
    ],
    goals: [
      {
        label: 'a user has installed the app from the link',
        test: (f) => !!f.copy,
        hint: (f) => ['pear install <link>', `pear install ${link(f.old, '<link>')}`]
      }
    ]
  },
  {
    id: 'update',
    act: 'One key',
    title: 'Ship an update',
    text: [
      'The release loop, once more so it sticks: version, make, stage, seed. Each one only sees what the one before it left.',
      "Watch the user's copy. It moves when the seeders have the new release, not before."
    ],
    goals: [
      {
        label: 'package.json has a higher version',
        test: raised,
        hint: () => ['npm version patch, minor or major raises it.', 'npm version patch']
      },
      {
        label: 'a build of that version',
        test: (f) => raised(f) && !!f.build && !!f.old && f.build[1].upgrade === f.href(f.old),
        hint: () => [
          'The build made earlier still says the old version.',
          'pear make --path out/make'
        ]
      },
      {
        label: 'staged on the link',
        test: (f) =>
          raised(f) &&
          !!f.old &&
          !!f.rel(f.old) &&
          f.rel(f.old).version === f.pkg.version &&
          f.rel(f.old).targets,
        hint: (f) => [
          'Same link as before: that is where copies look.',
          `pear stage ${link(f.old, '<link>')} ${f.dir}`
        ]
      },
      {
        label: "the user's copy has updated itself",
        test: (f) => !!f.copy && f.copy.path.length > 1 && f.copy.version === f.pkg.version,
        hint: (f) => [
          'The copy asks the seeders. What do the seeders have?',
          `pear seed ${link(f.old, '<link>')}`
        ]
      }
    ]
  },
  {
    id: 'keys',
    act: 'A quorum',
    title: 'A key for each signer',
    text: [
      'That link can be written by whoever holds one machine. A multisig link can only be written when enough of a fixed set of people sign.',
      'For real, each signer makes a key on their own machine and sends you the public half. Here you are all three: `pear multisig keys get <name>` for alice, bob and carol. Each asks for a password, and signing will ask for it again.',
      'A name only labels the key files on this machine. pear.json gets the public key it prints, not the name; signing takes the name, to pick which key signs.'
    ],
    goals: [
      {
        label: (f) => `three signing keys (${Math.min(f.names.length, 3)} of 3)`,
        test: (f) => f.names.length >= 3,
        hint: (f) => [
          'pear multisig keys get <name> makes the key if it is not there, and prints its public half.',
          `pear multisig keys get ${['alice', 'bob', 'carol'].find((n) => !f.names.includes(n)) || 'dave'}`
        ]
      }
    ]
  },
  {
    id: 'config',
    act: 'A quorum',
    title: 'pear.json, and the link it gives',
    text: [
      'The multisig link is worked out from three things in pear.json: the public keys in their order, a namespace, and the quorum. Nothing else, and no network. Change any of them and it is a different link, so they are fixed from the day the app ships on it.',
      '`nano pear.json` opens the file (a stand-in for your editor). Then ask pear for the link.'
    ],
    goals: [
      {
        label: 'pear.json lists the public keys, a namespace and a quorum of 2 or more',
        test: (f) =>
          !!f.config &&
          f.config.publicKeys.length >= 2 &&
          f.quorum >= 2 &&
          f.quorum <= f.config.publicKeys.length,
        hint: () => [
          'pear multisig (with no more words) shows an example of the file.',
          'nano pear.json'
        ]
      },
      {
        label: 'pear multisig link has printed the link',
        test: (f) => !!f.m && f.world.events('multisig-link').some((e) => e.key === f.m.key),
        hint: () => ['It reads pear.json in the folder you are in.', 'pear multisig link']
      }
    ]
  },
  {
    id: 'bridge',
    act: 'The bridge',
    title: 'Build the bridge release',
    text: [
      'Users follow the old link. The bridge is one last release they get from it: the same app, but built to follow the multisig link from then on.',
      'So the field comes first again, then the version, then the build. pear will not complain if you build first: the build would just keep following the old link.'
    ],
    goals: [
      {
        label: "package.json's upgrade field is the multisig link",
        test: (f) => !!f.m && f.pkg.upgrade === f.m.href,
        hint: (f) => [
          'A build follows whatever link is in its upgrade field. It has to be changed before the build is made.',
          `npm pkg set upgrade=${f.m ? f.m.href : '<multisig link>'}`
        ]
      },
      bridge.version,
      bridge.build
    ]
  },
  {
    id: 'bridge-stage',
    act: 'The bridge',
    title: 'Stage the bridge away from users',
    text: [
      'The bridge must not reach users yet: it would send them to a multisig link with nothing on it. Stage it on a new link that nobody installs from.'
    ],
    goals: [bridge.staged]
  },
  {
    id: 'provision',
    act: 'The bridge',
    title: 'Provision it, and get it seeded',
    text: [
      'A commit can only move a release onto the multisig link if it is a continuation of what is there. provision makes that: it copies production, then puts your staged release on top, on a third link. Nothing is on the multisig link yet, so production is its verlink at length 0: pear://0.0.<key>.',
      'Then seed the result, and have the seeders follow the multisig link too. `pear provision --dry-run` shows what would happen first.'
    ],
    goals: [
      bridge.provisioned((f) => (f.m ? `pear://0.0.${f.m.key}` : 'pear://0.0.<multisig key>')),
      bridge.seeded,
      {
        label: 'the seeders follow the multisig link, ready for the commit',
        test: (f) => !!f.m && !!f.m.link && f.m.link.peers !== null,
        hint: (f) => [
          'A commit is not finished until seeders have it. Seeders that already follow the link take it the moment it lands.',
          `pear seed ${f.m ? f.m.href : '<multisig link>'}`
        ]
      }
    ]
  },
  {
    id: 'request',
    act: 'The bridge',
    title: 'Ask for signatures',
    text: [
      'A request says: put exactly this length of the provisioned link onto the multisig link. pear refuses to make one for a release that is not fully seeded, because signers could not check it.',
      'The guide keeps the request in a file. Try it if you like: pear multisig request --json <verlink> | jq -r \'select(.tag=="final") | .data.request\' > request.txt, then "$(cat request.txt)" wherever the request goes.'
    ],
    goals: [bridge.requested]
  },
  {
    id: 'sign',
    act: 'The bridge',
    title: 'Check it, then sign it',
    text: [
      'A request is opaque. A signer finds out what it is for before signing: `pear multisig verify <provisioned verlink> <request>` with no responses checks it against the link, and `pear info <link>` shows the app and version on it.',
      'Then sign, as two of your signers. Each response goes back to whoever is coordinating the release.'
    ],
    goals: [bridge.looked, bridge.signed]
  },
  {
    id: 'commit',
    act: 'The bridge',
    title: 'Verify, then commit',
    text: [
      'verify with the responses is the dry run of the commit: it counts the quorum and writes nothing. Commit when it passes.',
      'A commit prints "Committed" and then waits for seeders. It is not done until they have it: do not stop it.'
    ],
    goals: [
      bridge.verified,
      bridge.committed,
      {
        label: 'seeders hold the multisig link',
        test: (f) => !!f.m && !!f.m.link && f.m.link.length > 0 && f.world.seeded(f.m.link),
        hint: (f) => [
          'The link is only as available as its seeders.',
          `pear seed ${f.m ? f.m.href : '<multisig link>'}`
        ]
      }
    ]
  },
  {
    id: 'publish',
    act: 'The bridge',
    title: 'Publish the bridge on the old link',
    text: [
      'Only now. The multisig link has the release and seeders serve it, so it is safe to send users there: put the bridge build on the old link, and seed it.',
      'Their copies take it as an ordinary update, and from then on follow the multisig link. Keep the old link seeded for as long as copies might still be on it, and publish nothing more there.'
    ],
    goals: [
      {
        label: 'the bridge build is on the old link',
        test: (f) =>
          !!f.old &&
          !!f.m &&
          !!f.rel(f.old) &&
          f.rel(f.old).upgrade === f.m.href &&
          f.rel(f.old).targets,
        hint: (f) => [
          'The old link is still an ordinary link: stage to it as before.',
          `pear stage ${link(f.old, '<old link>')} ${f.dir}`
        ]
      },
      {
        label: "the user's copy now follows the multisig link",
        test: (f) => !!f.copy && !!f.m && f.copy.follows === f.m.href,
        hint: (f) => [
          'The copy asks the seeders of the old link.',
          `pear seed ${link(f.old, '<old link>')}`
        ]
      }
    ]
  },
  {
    id: 'routine',
    act: 'Routine',
    title: 'The next release',
    text: [
      'From now on every release goes the same way, and this is the part worth knowing by heart: version, make, stage, provision, seed, request, sign, verify, commit.',
      'One thing changed. The multisig link has content now, so production is its current verlink (`pear info` shows it), and the release has to continue from it. The old link has no part in this any more.'
    ],
    goals: [
      routine.version,
      routine.build,
      routine.staged,
      routine.provisioned((f) =>
        f.m && f.m.link ? f.world.verlink(f.m.link) : '<multisig verlink>'
      ),
      routine.seeded,
      routine.requested,
      routine.signed,
      routine.verified,
      routine.committed,
      {
        label: "the user's copy has it, from the multisig link",
        test: (f) =>
          f.commits.length > 1 &&
          !!f.copy &&
          !!f.m.rel &&
          f.copy.version === f.m.rel.version &&
          f.copy.follows === f.m.href,
        hint: (f) => [
          'Is the multisig link seeded at its new length?',
          `pear seed ${f.m ? f.m.href : '<multisig link>'}`
        ]
      }
    ]
  },
  {
    id: 'drill',
    act: 'From memory',
    title: 'All of it again, from nothing',
    fresh: true,
    noHints: 'No hints in this one. pear help, and the messages pear gives, are the way through.',
    freshNote: 'a new, empty world: no links, no keys, nothing released',
    text: [
      "A new world: no links, no keys, pear-pal at 1.0.0 and unreleased. Take it from the first link to a release through the quorum. There are no hints here, but `pear help`, `links` and pear's own messages still tell you where you are.",
      'Come back to this step whenever you like: `drill` starts it over.'
    ],
    goals: [
      {
        label: 'released on a link of its own, seeded, and installed by a user',
        test: (f) => !!f.copy
      },
      {
        label: 'a quorum: keys, pear.json, and the multisig link printed',
        test: (f) =>
          !!f.m && f.quorum >= 2 && f.world.events('multisig-link').some((e) => e.key === f.m.key)
      },
      {
        label: 'a bridge build that follows the multisig link, staged away from users',
        test: (f) => !!f.stage || f.commits.length > 0
      },
      {
        label: 'provisioned against the multisig link, and seeded',
        test: (f) => (f.provisioned && f.world.seeded(f.prov)) || f.commits.length > 0
      },
      {
        label: 'requested, signed by a quorum, verified',
        test: (f) => (f.verified && f.responses.length >= f.quorum) || f.commits.length > 0
      },
      {
        label: 'committed, and the multisig link seeded',
        test: (f) => f.commits.length > 0 && f.world.seeded(f.m.link)
      },
      {
        label: "the bridge published on the old link: the user's copy follows the multisig link",
        test: (f) => !!f.copy && !!f.m && f.copy.follows === f.m.href
      },
      {
        label: 'one more release through the quorum reaches the user',
        test: (f) =>
          f.commits.length > 1 &&
          !!f.copy &&
          !!f.m.rel &&
          f.copy.version === f.m.rel.version &&
          f.copy.path.length > 2
      }
    ]
  }
]

// ── mistakes pear does not stop ─────────────────────────────────────────────

function slips(world) {
  const out = []
  const events = world.events()
  let config = null
  try {
    config = world.multisigConfig()
  } catch {}
  const mkey = config ? world.multisigKey(config) : null
  const mhref = mkey ? 'pear://' + mkey : null
  const firstCommit = events.findIndex((e) => e.type === 'commit')
  const copy = world.state.installed
  const oldKey = copy ? copy.from : null

  events.forEach((e, i) => {
    if (e.type === 'stage' && !e.targets) {
      out.push({
        at: i,
        id: 'source-staged',
        text: 'The project folder was staged, not the folder pear make wrote. There is no build on that link for anyone to install.'
      })
    }
    if (e.type === 'stage' && e.targets && /YOUR_KEY_HERE/.test(e.upgrade)) {
      out.push({
        at: i,
        id: 'no-upgrade',
        text: 'A build was staged that was made before the upgrade field was set. Copies of it would never look for an update.'
      })
    }
    if ((e.type === 'stage' || e.type === 'provision') && mhref && e.upgrade === mhref) {
      const key = e.type === 'stage' ? e.key : e.target
      if (key === oldKey && (firstCommit === -1 || i < firstCommit)) {
        out.push({
          at: i,
          id: 'bridge-early',
          text: 'The bridge went onto the old link before anything was committed to the multisig link. Users who take it are sent to a link with nothing on it.'
        })
      }
    }
    if (e.type === 'commit') {
      const checked = events
        .slice(0, i)
        .some((v) => v.type === 'verify' && v.request === e.request && v.quorum >= v.needed)
      if (!checked) {
        out.push({
          at: i,
          id: 'no-verify',
          text: 'A commit was made without verifying the request with its responses first. verify is the dry run: it costs nothing and a commit cannot be taken back.'
        })
      }
    }
    if ((e.type === 'request' || e.type === 'verify' || e.type === 'commit') && e.force) {
      out.push({
        at: i,
        id: 'forced',
        text: 'A seeding check was forced past. Those checks are what keep a commit from landing where nobody can fetch it.'
      })
    }
    if (e.type === 'commit-aborted') {
      out.push({
        at: i,
        id: 'commit-stopped',
        text: 'A commit was stopped while it waited for seeders. It had already written the release: only this machine has it until the multisig link is seeded.'
      })
    }
  })

  // The old link, after the bridge.
  if (oldKey && mhref) {
    const bridge = events.findIndex(
      (e) => e.type === 'stage' && e.key === oldKey && e.upgrade === mhref
    )
    if (bridge !== -1) {
      const later = events.findIndex(
        (e, i) => i > bridge && e.type === 'stage' && e.key === oldKey && e.upgrade !== mhref
      )
      if (later !== -1) {
        out.push({
          at: later,
          id: 'old-link-reused',
          text: 'Something else was published on the old link after the bridge. Copies still on that link would be led away from the multisig link.'
        })
      }
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

// A world for a step that starts from nothing.
function freshWorld(n = 1) {
  return new World(World.fresh({ seed: 'drill-' + n }))
}

module.exports = { steps, facts, slips, freshWorld }
