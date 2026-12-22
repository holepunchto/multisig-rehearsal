# multisig-rehearsal
Rehearse a Pear app's move to multisig in a simulated terminal

Rehearse taking a Pear app to multisig, in a terminal that only pretends.

It is for the order of operations, not for a working signed drive. You type
real `pear` commands, in full, in the order the migration needs them. The
terminal checks them with pear's own command definitions (taken from pear
3.8.1), so arguments, flags, `--help` and usage errors are the real ones. Then
it fakes what the command would do, on a small made-up network: two seeders, a
user who installed the app, and as many signers as you make keys for. Where real
pear refuses something, the rehearsal refuses it with pear's code and wording.
Where real pear lets a mistake through without a word, so does the rehearsal,
and then points it out.

Nothing is staged, seeded or signed anywhere. Your real pear is not used.

```
npm install
npm start          # or: bare bin.js
```

Until bare-rehearsal is published, it is a `file:` dependency: clone it next to this folder
(`../bare-rehearsal`) before `npm install`.

Your place is kept in `~/.multisig-rehearsal/state.json`. `--fresh` starts
over, with a new journal (write a `report` first to keep the old one), `--state <file>` keeps it somewhere else, `--no-save` keeps nothing.

## What it covers

Sixteen steps in five parts:

1. **One key.** `pear touch`, `npm pkg set upgrade=…`, `pear make`,
   `pear stage`, `pear seed`, `pear install`, and an update shipped the same
   way.
2. **A quorum.** `pear multisig keys get` for three signers, `pear.json`, and
   `pear multisig link`.
3. **The bridge.** Point `upgrade` at the multisig link and raise the version
   before building; stage on a link of its own; `pear provision` against
   `pear://0.0.<multisig key>`; seed; `pear multisig request`; check, then
   `sign` as two signers; `verify`; `commit`; then publish the bridge on the old
   link, and watch the user's copy move over.
4. **Routine.** The next release, with production as the multisig link's
   current verlink.
5. **From memory.** All of it again, in a new world, without hints.

Each step lists goals. A goal is a question about the simulated world ("do two
seeders hold the provisioned link?"), not about what was typed, so any command
line that gets there counts. `hint` gives a nudge first, then the command.

## In the terminal

- **Tab** completes commands, flags and the long values: links, verlinks,
  requests and responses. Where pear wants a verlink it offers verlinks, and
  each comes with a note saying which link it is.
- Just enough shell for the guide's commands: quotes, `$(…)`, `NAME=value`,
  `$NAME`, `|`, `>`, `;`, `&&`, and `cat`, `ls`, `echo`, `jq` (paths and
  `select(.tag == "final")`), `npm pkg set|get`, `npm version`. The documented
  `pear multisig request --json … | jq -r 'select(.tag=="final") | .data.request' > request.txt`
  works, and `"$(cat request.txt)"` after it.
- `nano pear.json` (or `vi`, `code`) opens a small form in place of an editor:
  pick the signers' keys in order, a namespace, a quorum.
- Passwords are asked for and typed blind, as pear does. `pear multisig sign`
  refuses to run piped or redirected, as the guide warns.
- `pear seed` runs until ctrl+c (or until every `--until-sync` peer has
  synced). The seeders copy a link while you seed it and keep what they
  copied, so a later stage reaches them only when you seed again.
- A first commit with nobody following the multisig link waits at "Waiting for
  remote seeders", as pear does. Enter stands for the seeders starting; ctrl+c
  stops it, and that is noted as a slip.
- Rehearsal words, which are not commands: `hint`, `task`, `links`, `steps`,
  `slips`, `next`, `drill`, `feedback`, `report`, `help`, `reset`, `exit`.

## Feedback and reports

This rehearsal is also how we find out where the multisig flow loses people.
If a step confuses you, a hint does not help, or something looks wrong, press
**F2** (or type `feedback`). Pick what kind of note it is, write a line or two,
and press ctrl+s. The note is attached to the step you are on.

When you are done, or stuck for good, type **`report`**. It writes one JSON
file and tells you where it is. Send it to us: <!-- TODO: where reports go -->.

- **What is in it:** every command you typed here and what the rehearsal
  printed back; the hints you asked for; the steps you reached; your notes;
  and which version of this rehearsal and of pear (3.8.1) it was.
- **What is not:** the passwords you typed (a report says `secret-1`, the same
  for the same password), your real paths, user name or host name. The world
  in here is made up, and so are its keys.
- **Where it is kept:** the session is kept as you go, in
  `~/.multisig-rehearsal/state.journal.jsonl`. Nothing leaves your machine
  unless you send the file.

We read reports with bare-rehearsal's `digest` and `replay`: your session,
played again on this workshop. The `evaluate-report` skill in Claude Code
turns one into findings and proposed fixes. See bare-rehearsal's
`docs/reports.md`.

## How close to pear it is

- **Taken from pear 3.8.1's source:** every command, argument, flag, summary,
  description and `--help` text, and the wording of usage errors (from its
  `cmd/index.js`); every refusal the rehearsal makes (the link checks, the
  `pear.json` checks, provision's version checks, multisig's seeding and
  compatibility checks with their codes); the `Password:` prompts; the hints
  printed after each command; the layout of `stage`, `provision`, `info`,
  `multisig verify` and `commit`, and the field rows and peer lines of `seed`.
- **Compared with real pear:** help and usage errors. `scripts/capture-pear-help.js`
  runs pear v3.8.1's own `cmd/index.js` with a stub sidecar and records what it
  prints for 57 command lines (every command's help at every depth, `pear help
<cmd>`, usage errors, a `--json` error); a test checks the rehearsal prints the
  same. Two differences are on purpose: the header's second line says
  "(simulated)" where pear prints its upgrade link, and links in the footer are
  plain text, not terminal hyperlinks.
- **Approximated, not compared with real output:** what `pear make` and
  `pear install` print (that comes from the pear-make and pear-install
  packages, not pear), the file list in `stage`'s diff, and `seed`, which for
  real is a live table and here is plain lines.

## What is not like the real thing

- Requests and responses are shorter than pear's (120 and 88 characters
  instead of about 437 and 313).
- Links and keys are made up, deterministically: the same moves give the same
  links.
- No waiting on the network, and no failure from it. Where real pear would sit
  waiting for a link nobody serves, the rehearsal says so and waits for ctrl+c.
- `pear dump` writes nothing; `--list` and `<link>/package.json -` work.
- `keys add`, `build`, `gc`, `data` and the rest of pear are known (help works)
  but not simulated.
- The machine is always `linux-x64`, in the build path and in `pear info`.
- The passwords given to `keys get` are not kept, only a salted digest to tell
  a right one from a wrong one: someone may type a password they use for real.
- Started through a wrapper that leaves it without a controlling terminal (as
  fish's `npm` does through `sfw`), it is not told when the window is resized,
  so it asks for the size once a second instead.

## How it is put together

The screen, the shell, tab completion, the course engine and saving are
[bare-rehearsal](../bare-rehearsal)'s. What is here is the multisig workshop:

- `lib/workshop.js`: the workshop, as bare-rehearsal takes it. Start here.
- `lib/pear/definition.js`: pear 3.8.1's `cmd/index.js`, as a function that
  takes the runners. The changes are listed at its top; moving to a newer pear
  means taking that tag's file and making the same changes (or, once pear
  exports it, requiring it: see bare-rehearsal's
  `docs/plans/pear-cmd-definition.md`).
- `lib/pear/run.js`: the runners, one per pear command, with pear's hints, and
  pear's usage header and footer.
- `lib/programs.js`: `pear` (pear's definitions through bare-rehearsal's
  `cli`) and `npm`.
- `lib/world.js`: the simulated world and the order of operations. Every
  refusal pear makes is here, with its code and message.
- `lib/course.js`: the steps, their goals and hints, and the slips: mistakes
  pear lets through.
- `lib/complete.js`: what tab offers for each kind of value.
- `lib/editor.js`, `lib/links.js`: the pear.json editor and the links table.
- `scripts/capture-pear-help.js`, `test/fixtures/`: real pear's output, to
  test against.

```
npm test
bare node_modules/bare-rehearsal/bin.js check lib/workshop.js   # walk every hint, draw every size
```

## License

Apache-2.0. See NOTICE.
