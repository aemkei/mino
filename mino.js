// Mino: a clock in a maze.
//
// The maze is a grid of pixels, turned by -45°. Seen closely it is made of
// fixed points, two pixels apart diagonally, and one wall of 3 pixels centred
// between every two neighbouring cells. Each wall is either horizontal or
// vertical, so any maze becomes any other by turning walls by 90°.

// ---- Settings ----

const OPTIONS = {
  frame: {
    '400x300': '400 × 300', '600x600': '600 × 600',
    '400x600': '400 × 600', '600x400': '600 × 400',
  },
  size: { xs: 'XS', s: 'S', m: 'M', l: 'L', xl: 'XL' },
  time: {
    now: 'Now', random: 'Random', '11:11': '11:11', '12:34': '12:34', '01:23': '01:23',
    '10:57': '10:57', '20:48': '20:48', '00:00': '00:00',
  },
  animation: {
    none: 'None', center: 'From center', scattered: 'Center + random', random: 'Random',
  },
  speed: { fast: 'Fast', brisk: 'Brisk', medium: 'Medium', relaxed: 'Relaxed', slow: 'Slow' },
  // how the maze goes while it is pressed
  press: {
    none: 'None', blocks: 'Blocks', dust: 'Dust', sweep: 'Sweep',
    unwind: 'Unwind', unwindcenter: 'Unwind to center',
  },
};

const SECONDS = { fast: 1, brisk: 1.5, medium: 2.5, relaxed: 3.5, slow: 5 };

// Half the frame's shorter side, in steps (see below). The widest time
// needs 25, so larger numbers mean smaller digits.
const HALF = { xs: 50, s: 42, m: 38, l: 34, xl: 30 };

// Reads a time such as 1:23 or 01:23 as 01:23, anything else as null
const parseTime = text =>
  (/^([01]?\d|2[0-3]):[0-5]\d$/.test(text) ? text.padStart(5, '0') : null);

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const settings = {
  frame: '400x300', size: 'xl', time: 'now',
  animation: calm ? 'none' : 'scattered', speed: 'slow',
  press: calm ? 'none' : 'blocks',
};

const $ = id => document.getElementById(id);

// Settings are kept in the URL: mino.html#frame=600x400&time=11:11
function readUrl() {
  for (const [name, value] of new URLSearchParams(location.hash.slice(1))) {
    const time = name === 'time' && parseTime(value);
    if (time) settings.time = time;
    else if (Object.hasOwn(OPTIONS, name) && Object.hasOwn(OPTIONS[name], value)) settings[name] = value;
  }
}

function writeUrl() {
  const hash = Object.entries(settings).map(([name, value]) => `${name}=${value}`).join('&');
  history.replaceState(null, '', '#' + hash);
}

// ---- Geometry ----
// Screen lengths are counted in steps: stripe width / √2, the spacing of the
// turned pixels' corners. Pixel corner (x, y) lands at x + y steps to the
// right and y - x steps down. The frame is a whole number of steps wide and
// high, so its edges and corners always cut exactly through pixel corners.
// Few screens are, so in fullscreen the nearest whole numbers are stretched
// to fit, by too little to see.

const TALL = 3;   // digits are 3 cells high, a cell is 4 pixels

const isFull = () => $('stage').classList.contains('full');

const frameSize = () => (isFull()
  ? [$('stage').clientWidth, $('stage').clientHeight]
  : settings.frame.split('x').map(Number));

function layout() {
  const [width, height] = frameSize(), shorter = Math.min(width, height);
  const [halfX, halfY] = [0, -1, 1]
    .map(offset => {
      const scale = (HALF[settings.size] + offset) / shorter;
      const halves = [width * scale, height * scale].map(Math.round);
      return { halves, stretch: Math.abs(Math.log(halves[0] / halves[1] * height / width)) };
    })
    .reduce((best, next) => (next.stretch < best.stretch ? next : best)).halves;
  return {
    key: `${width} ${height} ${settings.size}`,
    width, height, halfX, halfY,
    // cells needed to cover the turned frame
    n: Math.ceil(Math.hypot(halfX, halfY) * Math.SQRT2 / 4) + 3,
    // Pixel corners are on the frame's corners if the sum is odd. If not,
    // half a pixel moves them there.
    nudge: (halfX + halfY) % 2 ? 0.5 : 0,
  };
}

// The frame in CSS pixels, scaled down to fit small screens
function resize({ width, height, halfX, halfY }) {
  const scale = Math.min(1, $('stage').clientWidth / width);
  const frame = $('frame');
  frame.setAttribute('width', Math.round(width * scale));
  frame.setAttribute('height', Math.round(height * scale));
  frame.setAttribute('viewBox', `${-halfX} ${-halfY} ${2 * halfX} ${2 * halfY}`);

  // centring can leave it on half a pixel, which would blur its edges
  frame.style.translate = 'none';
  const { left, top } = frame.getBoundingClientRect();
  const snap = edge => Math.round(edge * devicePixelRatio) / devicePixelRatio - edge;
  frame.style.translate = `${snap(left + scrollX)}px ${snap(top + scrollY)}px`;
}

// ---- Maze ----

const formatTime = (hours, minutes) =>
  [hours, minutes].map(v => String(v).padStart(2, '0')).join(':');

function timeToShow() {
  if (settings.time === 'random') return picked;
  if (settings.time !== 'now') return settings.time;
  const now = new Date();
  return formatTime(now.getHours(), now.getMinutes());
}

// Any time but the one on screen
function randomTime() {
  const minute = Math.floor(Math.random() * 1440);
  const time = formatTime(Math.floor(minute / 60), minute % 60);
  return time === timeToShow() ? randomTime() : time;
}

// What "random" shows, until it is chosen again
let picked = randomTime();

// A digit's lines, as Maze.digit returns them, as [x, y, width, height] in
// pixels. The grid is n cells wide, a cell is `size` pixels.
const digitLines = (lines, n, size) => lines.map(([direction, i]) => {
  const x = size * (i % n) + size / 2, y = size * Math.floor(i / n) + size / 2;
  return direction === 'right' ? [x, y, size + 1, 1] : [x, y, 1, size + 1];
});

// A new maze around the time. Returns each wall's direction (0 horizontal,
// 1 vertical), the lines of the clock alone, and the pixel that belongs in the middle of
// the frame.
function createMaze({ n, nudge }, time) {
  const widths = [...time].map(char => (char === ':' ? 1 : Maze.width(+char)));
  const clockWidth = widths.reduce((a, b) => a + b);
  const left = Math.round((n - clockWidth) / 2), top = Math.round((n - TALL) / 2);

  let x = left;
  const parts = [...time].map((char, i) => {
    const part = { char, x, w: widths[i] };
    x += widths[i];
    return part;
  });

  // seal the clock, grow the maze around it, then add the digits
  const tree = Maze.tree(n, 0.5, Maze.block(n, left, top, clockWidth, TALL));
  const lines = [];
  for (const part of parts) {
    // colon: a wall from above runs into the top cell, which leaves two dots
    if (part.char === ':') {
      tree.down[(top - 1) * n + part.x] = 1;
      for (const row of [1, 2]) lines.push([4 * part.x + 2, 4 * (top + row) + 2, 1, 1]);
    } else lines.push(...digitLines(Maze.digit(tree, part.x, top, +part.char), n, 4));
  }

  const directions = new Float32Array(2 * n * n);
  for (let i = 0; i < n * n; i++) {
    directions[i] = tree.right[i] ? 0 : 1;
    directions[n * n + i] = tree.down[i] ? 1 : 0;
  }
  return {
    directions,
    clock: {
      lines,
      left: 4 * left + 1, right: 4 * (left + clockWidth),
      top: 4 * top + 1, bottom: 4 * (top + TALL),
    },
    middle: [4 * left + 2 * clockWidth + nudge, 4 * top + 2 * TALL + nudge],
  };
}

// ---- Drawing ----

// A fixed point, and a wall at rest, which reaches over the points at both ends
const pointPath = (x, y) => `M${x} ${y}h1v1h-1z`;
const wallPath = (x, y, vertical) =>
  (vertical ? `M${x} ${y - 2}h1v5h-1z` : `M${x - 2} ${y}h5v1h-5z`);

// What is on screen: the layout, every wall's direction, the middle pixel
let view = null;

// The walls and pixels that can be seen, and the fixed points, for a layout
function prepare(space, middle) {
  const { n, halfX, halfY } = space;
  const place = (x, y) => {
    const dx = x - middle[0], dy = y - middle[1];
    return [dx + dy, dy - dx];
  };
  const visible = (x, y) => {
    const [u, v] = place(x, y);
    return Math.abs(u) < halfX + 8 && Math.abs(v) < halfY + 8;
  };

  const walls = [], tiles = [];
  for (let y = 0; y < 4 * n; y++)
    for (let x = 0; x < 4 * n; x++) {
      if (!visible(x + 0.5, y + 0.5)) continue;
      const [u, v] = place(x + 0.5, y + 0.5);
      tiles.push({ x, y, u: u / halfX, v: v / halfY, distance: Math.hypot(u, v), covered: false });
    }
  let points = '';
  for (let b = 0; b < n; b++)
    for (let a = 0; a < n; a++) {
      const i = b * n + a, x = 4 * a, y = 4 * b;
      for (const [px, py] of [[x, y], [x + 2, y + 2]])
        if (visible(px, py)) points += pointPath(px, py);
      for (const [id, px, py] of [[i, x + 4, y + 2], [n * n + i, x + 2, y + 4]]) {
        if (!visible(px, py)) continue;
        const [u, v] = place(px, py);
        walls.push({ id, x: px, y: py, u: u / halfX, v: v / halfY });
      }
    }
  return { walls, points, tiles };
}

// One path for everything, so there are no seams between the pieces
function paint() {
  let d = view.points;
  for (const { id, x, y } of view.walls) {
    const direction = view.directions[id];
    if (direction % 1 === 0) {
      d += wallPath(x, y, direction % 2);
      continue;
    }
    const angle = direction * Math.PI / 2, c = Math.cos(angle), s = Math.sin(angle);
    const corner = (p, q) => `${(x + 0.5 + p * c - q * s).toFixed(3)} ${(y + 0.5 + p * s + q * c).toFixed(3)}`;
    d += `M${corner(-1.5, -0.5)}L${corner(1.5, -0.5)}L${corner(1.5, 0.5)}L${corner(-1.5, 0.5)}z`;
  }
  $('walls').setAttribute('d', d);
  $('maze').setAttribute('transform', centred(view.middle));
}

// Turns pixels by -45° and puts one of them in the middle of the frame
const centred = ([x, y]) => `matrix(1 -1 1 1 ${-x - y} ${x - y})`;

// ---- Time without the maze ----

const GAP = 3;              // pixels between the clock and the small text
const SMALL = 5;            // height of the small text in pixels
let battery = 87;           // an example, for browsers that don't tell

const rectPath = ([x, y, width, height]) => `M${x} ${y}h${width}v${height}h${-width}z`;

const PERCENT = ['#...#', '...#.', '..#..', '.#...', '#...#'];

// Small characters with lines as thick as the clock's, but half as long
function smallChar(char) {
  if (char === '%')
    return PERCENT.flatMap((row, y) => [...row].flatMap((dot, x) => (dot === '#' ? [[x, y, 1, 1]] : [])));
  const n = 2, tree = { n, right: new Uint8Array(8), down: new Uint8Array(8) };
  return digitLines(Maze.digit(tree, 0, 0, +char), n, 2).map(([x, y, ...size]) => [x - 1, y - 1, ...size]);
}

function smallText(text) {
  let path = '', x = 0;
  for (const char of text) {
    if (char === '%') x++;   // a little more space before the sign
    for (const [left, ...rest] of smallChar(char)) path += rectPath([x + left, ...rest]);
    x += (char === '%' ? PERCENT[0].length : 2 * Maze.width(+char) - 1) + 1;
  }
  return { path, width: x - 1 };
}

// The time on screen without the maze: each line with a white edge around it
let clock = null;

function paintClock(target) {
  clock = target.clock;
  $('time').setAttribute('transform', centred(target.middle));
  $('clock').setAttribute('d', clock.lines.map(rectPath).join(''));
  $('edge').setAttribute('d', clock.lines
    .map(([x, y, width, height]) => rectPath([x - 1, y - 1, width + 2, height + 2])).join(''));
}

// The battery above the clock's left end, the seconds below its right end
function paintSmall() {
  const place = (id, path, x, y) => {
    $(id).setAttribute('d', path);
    $(id).setAttribute('transform', `translate(${x} ${y})`);
  };
  const level = smallText(`${battery}%`);
  place('battery', level.path, clock.left, clock.top - GAP - SMALL);
  const seconds = smallText(String(new Date().getSeconds()).padStart(2, '0'));
  place('seconds', seconds.path, clock.right - seconds.width, clock.bottom + GAP);
}

async function watchBattery() {
  const source = await navigator.getBattery?.();
  if (!source) return;
  const read = () => { battery = Math.round(source.level * 100); };
  source.addEventListener('levelchange', read);
  read();
}

// ---- Animation ----

const ease = t => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const clamp = t => Math.min(1, Math.max(0, t));

// When a wall starts to turn: 0 first, 1 last. (u, v) is its place in the
// frame, from -1 to 1.
const fromCenter = ({ u, v }) => clamp(Math.hypot(u, v) / Math.SQRT2);
const DELAY = {
  center: fromCenter,
  scattered: wall => 0.6 * fromCenter(wall) + 0.4 * Math.random(),
  random: () => Math.random(),
};
const TURN = 0.3;   // share of the time that one wall takes

let running = 0;

function animate(target) {
  const { animation, speed } = settings;
  const duration = SECONDS[speed] * 1000;
  const from = view.middle;

  const moves = view.walls.map(wall => {
    const start = view.directions[wall.id], goal = target.directions[wall.id];
    // the nearest way to the goal's direction, clockwise or not at random
    const way = Math.random() < 0.5 ? 1 : -1;
    let end = way > 0 ? Math.ceil(start) : Math.floor(start);
    if (Math.abs(end % 2) !== goal) end += way;
    return { id: wall.id, start, end, delay: DELAY[animation](wall) };
  });

  let began = null;
  const frame = now => {
    began ??= now;
    const t = clamp((now - began) / duration);

    for (const { id, start, end, delay } of moves)
      view.directions[id] = start + (end - start) * ease(clamp((t - delay * (1 - TURN)) / TURN));
    // a narrower time has another middle: glide there
    view.middle = from.map((value, i) => value + (target.middle[i] - value) * ease(t));

    if (t < 1) running = requestAnimationFrame(frame);
    else Object.assign(view, target);
    paint();
  };
  running = requestAnimationFrame(frame);
}

// ---- Cover ----
// Hides the maze in black, pixel by pixel, and shows it again in the opposite
// order. A variant gives every pixel a number: the highest are hidden first.

const COVER_MS = 250, UNCOVER_MS = 100;
const BLOCK = 2;             // pixels
const BLOCK_RANDOM = 0.45;   // how ragged the edge is, from 0 to 1

const ORDER = {
  none: () => () => 0,

  // small blocks, roughly from the sides to the center
  blocks: () => {
    const random = new Map();
    return ({ x, y, u, v }) => {
      const key = `${Math.floor(x / BLOCK)} ${Math.floor(y / BLOCK)}`;
      if (!random.has(key))
        random.set(key, (1 - BLOCK_RANDOM) * fromCenter({ u, v }) + BLOCK_RANDOM * Math.random());
      return random.get(key);
    };
  },

  dust: () => () => Math.random(),

  // every line is pulled in along its own way, to the digits or to the center
  unwind: () => alongLines(({ x, y }) => isNextToDigit(x, y)),
  unwindcenter: () => alongLines(() => false),

  // along the time, from its start to its end
  sweep: () => ({ x }) => -x,
};

// Each digit has a closed ring around it, so the lines of the maze end next to
// the rings, this many pixels from a digit.
const NEXT = 3;

const isNextToDigit = (x, y) => clock.lines.some(([left, top, width, height]) =>
  x >= left - NEXT && x < left + width + NEXT && y >= top - NEXT && y < top + height + NEXT);

// Orders the pixels of each white line by how far they are from its anchor if
// you follow the line, as a share of its length: so all lines start and end at
// the same time. A line without an anchor gets one where it is closest to the
// center. Islands, whose anchor isn't next to a digit, are gone earlier, the
// outermost first.
const ISLAND_NEAR = 0.4, ISLAND_FAR = 0.85;   // share of the time they save

function alongLines(isAnchor) {
  const side = 4 * view.n, black = blackPixels();
  const white = view.tiles
    .filter(({ x, y, u, v }) => !black[y * side + x] && Math.max(Math.abs(u), Math.abs(v)) < 1.05)
    .sort((a, b) => a.distance - b.distance);
  const open = new Set(white.map(({ x, y }) => y * side + x));
  const farthest = white.at(-1).distance;
  const order = new Map();

  function follow(anchors) {
    if (!anchors.length) return;
    const queue = anchors.map(({ x, y }) => ({ i: y * side + x, length: 0, line: null }));
    for (const { i } of queue) open.delete(i);
    for (const pixel of queue)
      for (const i of [pixel.i - 1, pixel.i + 1, pixel.i - side, pixel.i + side]) {
        if (!open.delete(i)) continue;
        // each way out of an anchor is a line of its own
        const line = pixel.line ?? { length: 0 };
        line.length = pixel.length + 1;
        queue.push({ i, length: line.length, line });
      }

    const island = !isNextToDigit(anchors[0].x, anchors[0].y);
    const saved = island
      ? ISLAND_NEAR + (ISLAND_FAR - ISLAND_NEAR) * anchors[0].distance / farthest : 0;
    for (const { i, length, line } of queue)
      order.set(i, saved + (1 - saved) * (line ? length / line.length : 0));
  }
  follow(white.filter(isAnchor));
  for (const tile of white) if (open.has(tile.y * side + tile.x)) follow([tile]);

  const orderAt = (x, y) => order.get(y * side + x) ?? 0;
  // black pixels go with the white ones next to them
  return ({ x, y }) => orderAt(x, y) ||
    Math.max(orderAt(x - 1, y), orderAt(x + 1, y), orderAt(x, y - 1), orderAt(x, y + 1));
}

function blackPixels() {
  const { n, directions } = view, side = 4 * n;
  const black = new Uint8Array(side * side);
  const fill = (x, y) => { if (x < side && y < side) black[y * side + x] = 1; };
  for (let i = 0; i < n * n; i++) {
    const x = 4 * (i % n), y = 4 * Math.floor(i / n);
    fill(x, y);
    fill(x + 2, y + 2);
    for (const [id, wx, wy] of [[i, x + 4, y + 2], [n * n + i, x + 2, y + 4]]) {
      const vertical = Math.round(directions[id]) % 2;
      for (const k of [-1, 0, 1]) vertical ? fill(wx, wy + k) : fill(wx + k, wy);
    }
  }
  return black;
}

let covering = 0;

// neighbours in a row become one piece
function paintCover() {
  let d = '', start = null, last = null;
  const end = () => { if (start) d += rectPath([start.x, start.y, last.x - start.x + 1, 1]); };
  for (const tile of view.tiles) {
    if (!tile.covered) continue;
    if (!start || tile.y !== last.y || tile.x !== last.x + 1) { end(); start = tile; }
    last = tile;
  }
  end();
  $('cover').setAttribute('d', d);
}

function cover(on) {
  cancelAnimationFrame(covering);
  const { classList } = $('frame'), { tiles } = view;
  const duration = settings.press === 'none' ? 0 : on ? COVER_MS : UNCOVER_MS;

  const order = ORDER[settings.press]();
  for (const tile of tiles) tile.order = order(tile);
  const lowest = tiles.reduce((least, tile) => Math.min(least, tile.order), Infinity);
  const range = tiles.reduce((most, tile) => Math.max(most, tile.order), -Infinity) - lowest || 1;
  for (const tile of tiles) {
    const place = (tile.order - lowest) / range;
    tile.turn = on ? 1 - place : place;
  }
  if (on) classList.add('pressed');

  const began = performance.now();
  const frame = now => {
    const t = duration ? clamp((now - began) / duration) : 1;
    for (const tile of tiles) if (t >= tile.turn) tile.covered = on;
    paintCover();
    if (t < 1) covering = requestAnimationFrame(frame);
    else if (!on) classList.remove('pressed');
  };
  covering = requestAnimationFrame(frame);
}

// Show the current time in a new maze. A new layout has other walls, so it
// appears at once.
function show() {
  cancelAnimationFrame(running);
  const space = layout();
  const target = createMaze(space, timeToShow());
  paintClock(target);

  if (view?.key === space.key && settings.animation !== 'none') return animate(target);
  cancelAnimationFrame(covering);
  $('frame').classList.remove('pressed');
  view = { key: space.key, n: space.n, ...target, ...prepare(space, target.middle) };
  resize(space);
  paint();
  paintCover();
}

// ---- Controls ----

function buildSettings() {
  for (const [name, options] of Object.entries(OPTIONS)) {
    const group = document.querySelector(`[data-setting="${name}"]`);
    for (const [value, text] of Object.entries(options)) {
      const label = document.createElement('label'), input = document.createElement('input');
      Object.assign(input, { type: 'radio', name, value });
      // click, not change: choosing the same again draws a new maze
      input.addEventListener('click', () => choose(name, value));
      label.append(input, text);
      group.insertBefore(label, name === 'time' ? $('custom') : null);
    }
  }
}

function choose(name, value) {
  if (value === 'random' && name === 'time') picked = randomTime();
  settings[name] = value;
  syncSettings();
  writeUrl();
  if (name === 'press') preview();
  else show();
}

function syncSettings() {
  for (const input of document.querySelectorAll('input[type="radio"]'))
    input.checked = settings[input.name] === input.value;
  const own = !Object.hasOwn(OPTIONS.time, settings.time);
  $('custom').classList.toggle('active', own);
  // leave the field alone while someone types in it
  if (document.activeElement !== $('custom')) $('custom').value = own ? settings.time : '';
  $('frame').setAttribute('aria-label', `Maze that shows ${{ now: 'the current time', random: 'a random time' }[settings.time] ?? settings.time}`);
}

// Another window size only needs a new maze if it changes the layout
function refit() {
  const space = layout();
  if (space.key === view.key) resize(space);
  else show();
}

// The maze is hidden while the frame is pressed
const PREVIEW_MS = 900;
let pressed = false, secondsTimer = 0, previewing = 0;

function press() {
  clearTimeout(previewing);
  pressed = true;
  tickSeconds();
  cover(true);
}

function release() {
  if (!pressed) return;
  clearTimeout(previewing);
  pressed = false;
  clearTimeout(secondsTimer);
  cover(false);
}

// Presses by itself for a moment, to show a variant
function preview() {
  press();
  previewing = setTimeout(release, PREVIEW_MS);
}

function tickSeconds() {
  clearTimeout(secondsTimer);
  paintSmall();
  secondsTimer = setTimeout(tickSeconds, 1000 - (Date.now() % 1000) + 5);
}

function setFull(full) {
  $('stage').classList.toggle('full', full);
  refit();
}

// Browsers without fullscreen, such as on iPhones, fill the window instead
async function toggleFullscreen() {
  if (document.fullscreenElement) return document.exitFullscreen();
  if (isFull()) return setFull(false);
  try {
    await $('stage').requestFullscreen();
  } catch {
    setFull(true);
  }
}

// redraw right after each full minute
function tick() {
  if (settings.time === 'now') show();
  setTimeout(tick, 60000 - (Date.now() % 60000) + 5);
}

watchBattery().catch(() => {});   // not allowed: keeps the example
readUrl();
buildSettings();
syncSettings();
show();
setTimeout(tick, 60000 - (Date.now() % 60000) + 5);

$('settings').addEventListener('submit', event => event.preventDefault());
$('custom').addEventListener('input', event => {
  const time = parseTime(event.target.value.trim());
  if (time && time !== settings.time) choose('time', time);
});
$('custom').addEventListener('blur', syncSettings);
$('again').addEventListener('click', show);
$('frame').addEventListener('pointerdown', ({ button }) => { if (button === 0) press(); });
addEventListener('pointerup', release);
addEventListener('pointercancel', release);
$('frame').addEventListener('dblclick', toggleFullscreen);
document.addEventListener('fullscreenchange', () => setFull(Boolean(document.fullscreenElement)));
addEventListener('resize', refit);
addEventListener('hashchange', () => { readUrl(); syncSettings(); show(); });
