const { bind } = require('bare-rehearsal')
const workshop = require('./lib/workshop')
const { World, Waiting } = require('./lib/world')
const { steps, facts, slips } = require('./lib/course')

// The rehearsal, put together: bare-rehearsal's screen, shell and course, with
// this workshop in them.
const { App, Shell, Course, run, store, complete } = bind(workshop)

module.exports = {
  run,
  workshop,
  App,
  World,
  Waiting,
  Shell,
  Course,
  steps,
  facts,
  slips,
  complete,
  store
}
