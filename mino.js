// Mino: a clock in a maze.
//
// The maze is a grid of pixels, turned by -45°. Seen closely it is made of
// fixed points, two pixels apart diagonally, and one wall of 3 pixels centred
// between every two neighbouring cells. Each wall is either horizontal or
// vertical, so any maze becomes any other by turning walls by 90°.

// ---- Settings ----

const OPTIONS = {
  frame: { '600x600': '600 × 600', '400x600': '400 × 600', '600x400': '600 × 400' },
  size: { xs: 'XS', s: 'S', m: 'M', l: 'L', xl: 'XL' },
  time: {
    now: 'Now', '11:11': '11:11', '12:34': '12:34', '01:23': '01:23',
    '10:57': '10:57', '20:48': '20:48', '00:00': '00:00',
  },
  animation: {
    none: 'None', flicker: 'Flicker', together: 'All together',
    center: 'From center', sides: 'From sides', random: 'Random',
  },
  speed: { fast: 'Fast', slow: 'Slow', superslow: 'Super slow' },
};

const SECONDS = { fast: 1, slow: 5, superslow: 20 };

// Half the frame's shorter side, in steps (see below). The widest time
// needs 25, so larger numbers mean smaller digits.
const HALF = { xs: 50, s: 42, m: 38, l: 34, xl: 30 };

// Reads a time such as 1:23 or 01:23 as 01:23, anything else as null
const parseTime = text =>
  (/^([01]?\d|2[0-3]):[0-5]\d$/.test(text) ? text.padStart(5, '0') : null);

const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const settings = {
  frame: '600x600', size: 'l', time: 'now',
  animation: calm ? 'none' : 'center', speed: 'fast',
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

const TALL = 3;   // digits are 3 cells high, a cell is 4 pixels
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

function layout() {
  const [width, height] = settings.frame.split('x').map(Number);
  const unit = gcd(width, height), across = width / unit, down = height / unit;
  const k = Math.round(HALF[settings.size] / Math.min(across, down));
  const halfX = across * k, halfY = down * k;
  return {
    across, down, unit, halfX, halfY,
    // cells needed to cover the turned frame
    n: Math.ceil(Math.hypot(halfX, halfY) * Math.SQRT2 / 4) + 3,
    // Pixel corners are on the frame's corners if the sum is odd. If not,
    // half a pixel moves them there.
    nudge: (halfX + halfY) % 2 ? 0.5 : 0,
  };
}

// The frame in CSS pixels, scaled down in whole units to fit small screens
function resize({ across, down, unit, halfX, halfY }) {
  const fitting = Math.min(unit, Math.floor($('stage').clientWidth / across));
  const frame = $('frame');
  frame.setAttribute('width', across * fitting);
  frame.setAttribute('height', down * fitting);
  frame.setAttribute('viewBox', `${-halfX} ${-halfY} ${2 * halfX} ${2 * halfY}`);

  // centring can leave it on half a pixel, which would blur its edges
  frame.style.translate = 'none';
  const { left, top } = frame.getBoundingClientRect();
  const snap = edge => Math.round(edge * devicePixelRatio) / devicePixelRatio - edge;
  frame.style.translate = `${snap(left + scrollX)}px ${snap(top + scrollY)}px`;
}

// ---- Maze ----

function timeToShow() {
  if (settings.time !== 'now') return settings.time;
  const now = new Date();
  return [now.getHours(), now.getMinutes()].map(v => String(v).padStart(2, '0')).join(':');
}

// A new maze around the time. Returns each wall's direction (0 horizontal,
// 1 vertical) and the pixel that belongs in the middle of the frame.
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
  for (const part of parts) {
    // colon: a wall from above runs into the top cell, which leaves two dots
    if (part.char === ':') tree.down[(top - 1) * n + part.x] = 1;
    else Maze.digit(tree, part.x, top, +part.char);
  }

  const directions = new Float32Array(2 * n * n);
  for (let i = 0; i < n * n; i++) {
    directions[i] = tree.right[i] ? 0 : 1;
    directions[n * n + i] = tree.down[i] ? 1 : 0;
  }
  return {
    directions,
    middle: [4 * left + 2 * clockWidth + nudge, 4 * top + 2 * TALL + nudge],
  };
}

// ---- Drawing ----

// What is on screen: the layout, every wall's direction, the middle pixel
let view = null;

// The walls that can be seen, and the fixed points, for a layout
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

  const walls = [];
  let points = '';
  for (let b = 0; b < n; b++)
    for (let a = 0; a < n; a++) {
      const i = b * n + a, x = 4 * a, y = 4 * b;
      for (const [px, py] of [[x, y], [x + 2, y + 2]])
        if (visible(px, py)) points += `M${px} ${py}h1v1h-1z`;
      for (const [id, px, py] of [[i, x + 4, y + 2], [n * n + i, x + 2, y + 4]]) {
        if (!visible(px, py)) continue;
        const [u, v] = place(px, py);
        walls.push({ id, x: px, y: py, u: u / halfX, v: v / halfY });
      }
    }
  return { walls, points };
}

// One path for everything, so there are no seams between the pieces
function paint() {
  let d = view.points;
  for (const { id, x, y } of view.walls) {
    const direction = view.directions[id];
    if (direction % 1 === 0) {
      // at rest: reaches over the points at both ends
      d += direction % 2 ? `M${x} ${y - 2}h1v5h-1z` : `M${x - 2} ${y}h5v1h-5z`;
      continue;
    }
    const angle = direction * Math.PI / 2, c = Math.cos(angle), s = Math.sin(angle);
    const corner = (p, q) => `${(x + 0.5 + p * c - q * s).toFixed(3)} ${(y + 0.5 + p * s + q * c).toFixed(3)}`;
    d += `M${corner(-1.5, -0.5)}L${corner(1.5, -0.5)}L${corner(1.5, 0.5)}L${corner(-1.5, 0.5)}z`;
  }
  const [x, y] = view.middle;
  $('walls').setAttribute('d', d);
  $('walls').setAttribute('transform', `matrix(1 -1 1 1 ${-x - y} ${x - y})`);
}

// ---- Animation ----

const ease = t => (t < 0.5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2);
const clamp = t => Math.min(1, Math.max(0, t));

// When a wall starts to turn: 0 first, 1 last. (u, v) is its place in the
// frame, from -1 to 1.
const DELAY = {
  together: () => 0,
  center: ({ u, v }) => clamp(Math.hypot(u, v) / Math.SQRT2),
  sides: ({ u, v }) => 1 - clamp(Math.max(Math.abs(u), Math.abs(v))),
  random: () => Math.random(),
  flicker: () => Math.random(),
};
const TURN = 0.3;            // share of the time that one wall takes
const FLICKER_MS = 60;       // time between flips
const FLICKER_SHARE = 0.12;  // walls that flip each time

let running = 0;

function animate(target) {
  const { animation, speed } = settings;
  const duration = SECONDS[speed] * 1000;
  const turn = animation === 'together' ? 1 : TURN;
  const from = view.middle;

  const moves = view.walls.map(wall => {
    const start = view.directions[wall.id], goal = target.directions[wall.id];
    // the nearest way to the goal's direction, clockwise or not at random
    const way = Math.random() < 0.5 ? 1 : -1;
    let end = way > 0 ? Math.ceil(start) : Math.floor(start);
    if (Math.abs(end % 2) !== goal) end += way;
    return { id: wall.id, start, end, goal, delay: DELAY[animation](wall) };
  });

  let began = null, flipped = -1;
  const frame = now => {
    began ??= now;
    const t = clamp((now - began) / duration);

    if (animation === 'flicker') {
      const flip = Math.floor((now - began) / FLICKER_MS);
      for (const { id, goal, delay } of moves) {
        if (t >= delay) view.directions[id] = goal;
        else if (flip !== flipped && Math.random() < FLICKER_SHARE)
          view.directions[id] = Math.round(Math.abs(view.directions[id]) + 1) % 2;
      }
      flipped = flip;
    } else {
      for (const { id, start, end, delay } of moves)
        view.directions[id] = start + (end - start) * ease(clamp((t - delay * (1 - turn)) / turn));
    }
    // a narrower time has another middle: glide there
    view.middle = from.map((value, i) => value + (target.middle[i] - value) * ease(t));

    if (t < 1) running = requestAnimationFrame(frame);
    else Object.assign(view, target);
    paint();
  };
  running = requestAnimationFrame(frame);
}

// Show the current time in a new maze. A new layout has other walls, so it
// appears at once.
function show() {
  cancelAnimationFrame(running);
  const space = layout();
  const target = createMaze(space, timeToShow());
  const key = `${settings.frame} ${settings.size}`;

  if (view?.key === key && settings.animation !== 'none') return animate(target);
  view = { key, ...target, ...prepare(space, target.middle) };
  resize(space);
  paint();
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
  settings[name] = value;
  syncSettings();
  writeUrl();
  show();
}

function syncSettings() {
  for (const input of document.querySelectorAll('input[type="radio"]'))
    input.checked = settings[input.name] === input.value;
  const own = !Object.hasOwn(OPTIONS.time, settings.time);
  $('custom').classList.toggle('active', own);
  // leave the field alone while someone types in it
  if (document.activeElement !== $('custom')) $('custom').value = own ? settings.time : '';
  $('frame').setAttribute('aria-label', `Maze that shows ${settings.time === 'now' ? 'the current time' : settings.time}`);
}

// redraw right after each full minute
function tick() {
  if (settings.time === 'now') show();
  setTimeout(tick, 60000 - (Date.now() % 60000) + 5);
}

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
$('frame').addEventListener('click', show);
addEventListener('resize', () => resize(layout()));
addEventListener('hashchange', () => { readUrl(); syncSettings(); show(); });
