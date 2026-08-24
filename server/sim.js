/*
 * Loads the browser simulation files into this process so the server runs the
 * exact same physics, bot AI and collision rules as single player.
 *
 * The client files are plain <script> sources (no modules) so they can be
 * opened straight from the file system. Rather than duplicating them or adding
 * a build step, they are evaluated here in one shared context, which is how a
 * browser treats consecutive classic scripts.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const CLIENT_JS = path.join(__dirname, '..', 'js');
const FILES = ['config.js', 'utils.js', 'protocol.js', 'snake.js', 'world.js'];

function load() {
  const context = {
    Math, Date, console, Number, Object, Array, JSON, Map, Set, Infinity, NaN,
    Float32Array, Uint8Array, Int16Array, ArrayBuffer, DataView,
  };
  context.globalThis = context;
  vm.createContext(context);

  for (const file of FILES) {
    const src = fs.readFileSync(path.join(CLIENT_JS, file), 'utf8');
    vm.runInContext(src, context, { filename: `client/js/${file}` });
  }

  // Top-level const/class in a classic script are lexical bindings, not
  // properties of the global object, so pull them out by name.
  const exported = vm.runInContext(
    '({ CONFIG, SKINS, PICKABLE_SKINS, SECRETS, BOT_NAMES, TAU, Protocol, World, Snake, SpatialGrid,'
      + ' scoreForSegments, clamp, lerp, rand, randInt, pick, angleDiff, randomPointInCircle })',
    context
  );

  const missing = Object.entries(exported).filter(([, v]) => v === undefined).map(([k]) => k);
  if (missing.length) throw new Error('simulation did not export: ' + missing.join(', '));
  return exported;
}

module.exports = load();
