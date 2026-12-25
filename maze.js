// One-loop labyrinth.
//
// 1. Build a random spanning tree on a coarse n×n grid. Its branches are
//    the black walls.
// 2. Draw it on a fine pixel grid (4 pixels per coarse cell). The white
//    pixels that hug the tree form one closed path that passes every
//    cell: no dead ends, no branches, no holes.
//
// Pixel layout of one coarse cell (pixels 0..4, shared border at 0/4):
//   - lines at x%4==0 or y%4==0 are black (cell borders)
//   - the cell centre (2,2) is black (tree node)
//   - the 8 pixels around the centre are the white path
//   - a tree edge to a neighbour is black across the border, and the two
//     border pixels beside it turn white ("gates") so the path follows
//     the wall into the next cell and around it

const Maze = (() => {
  const rand = n => (Math.random() * n) | 0;

  // Spanning tree via "growing tree": mostly pick a random open cell
  // (bushy, lots of small turns), sometimes the newest (long corridors).
  // right[i] = edge from cell i to its right neighbour, down[i] = to below.
  // Cells marked in `blocked` are left out (the tree grows around them).
  // `start` is the first cell (random if left out).
  function tree(n, newest = 0.5, blocked = null, start = -1) {
    const right = new Uint8Array(n * n), down = new Uint8Array(n * n);
    const seen = blocked ? Uint8Array.from(blocked) : new Uint8Array(n * n);
    if (start < 0) do start = rand(n * n); while (seen[start]);
    seen[start] = 1;
    const list = [start];
    while (list.length) {
      const k = Math.random() < newest ? list.length - 1 : rand(list.length);
      const c = list[k], a = c % n, b = (c / n) | 0;
      const next = [];
      if (a > 0     && !seen[c - 1]) next.push([c - 1, right, c - 1]);
      if (a < n - 1 && !seen[c + 1]) next.push([c + 1, right, c]);
      if (b > 0     && !seen[c - n]) next.push([c - n, down, c - n]);
      if (b < n - 1 && !seen[c + n]) next.push([c + n, down, c]);
      if (!next.length) { list.splice(k, 1); continue; }
      const [to, edges, i] = next[rand(next.length)];
      edges[i] = 1;
      seen[to] = 1;
      list.push(to);
    }
    return { n, right, down };
  }

  // Pixel grid: 0 = white, 1 = black, 2 = red. Size P = 4n + 1.
  // `red` lists edges ([ 'right' | 'down', cell ]) to draw in red,
  // dots at both ends included.
  function pixels({ n, right, down }, red = []) {
    const P = 4 * n + 1, px = new Uint8Array(P * P);
    const set = (x, y, v) => { px[y * P + x] = v; };
    for (let y = 0; y < P; y++)
      for (let x = 0; x < P; x++)
        if (x % 4 === 0 || y % 4 === 0 || (x % 4 === 2 && y % 4 === 2)) set(x, y, 1);
    for (let b = 0; b < n; b++)
      for (let a = 0; a < n; a++) {
        const i = b * n + a, x = 4 * a + 2, y = 4 * b + 2;
        if (right[i]) {
          set(x + 1, y, 1); set(x + 2, y, 1); set(x + 3, y, 1);
          set(x + 2, y - 1, 0); set(x + 2, y + 1, 0);
        }
        if (down[i]) {
          set(x, y + 1, 1); set(x, y + 2, 1); set(x, y + 3, 1);
          set(x - 1, y + 2, 0); set(x + 1, y + 2, 0);
        }
      }
    for (const [dir, i] of red) {
      const x = 4 * (i % n) + 2, y = 4 * ((i / n) | 0) + 2;
      for (let k = 0; k <= 4; k++)
        if (dir === 'right') set(x + k, y, 2); else set(x, y + k, 2);
    }
    return { P, px };
  }

  // Count white loops and white pixels that aren't on a plain path
  // (fewer or more than 2 white neighbours). One loop and 0 = perfect.
  function check({ P, px }) {
    const white = (x, y) => x >= 0 && y >= 0 && x < P && y < P && !px[y * P + x];
    const seen = new Uint8Array(P * P);
    let loops = 0, bad = 0;
    for (let y = 0; y < P; y++)
      for (let x = 0; x < P; x++) {
        if (!white(x, y)) continue;
        const d = white(x + 1, y) + white(x - 1, y) + white(x, y + 1) + white(x, y - 1);
        if (d !== 2) bad++;
        if (seen[y * P + x]) continue;
        loops++;
        const stack = [[x, y]];
        seen[y * P + x] = 1;
        while (stack.length) {
          const [cx, cy] = stack.pop();
          for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]])
            if (white(nx, ny) && !seen[ny * P + nx]) { seen[ny * P + nx] = 1; stack.push([nx, ny]); }
        }
      }
    return { loops, bad };
  }

  // Seven-segment digit in a 2×3 block of cells whose top-left cell is
  // (A, B). Each segment is one wall between two cells of the block:
  //
  //    (A,B) -a- (A+1,B)
  //      f         b
  //   (A,B+1) -g- (A+1,B+1)
  //      e         c
  //   (A,B+2) -d- (A+1,B+2)
  const SEGMENTS = ['abcdef', 'bc', 'abdeg', 'abcdg', 'bcfg',
                    'acdfg', 'acdefg', 'abc', 'abcdefg', 'abcdfg'];

  // Mark a w×h block of cells with top-left (A, B).
  function block(n, A, B, w = 2, h = 3) {
    const cells = new Uint8Array(n * n);
    for (let y = B; y < B + h; y++) for (let x = A; x < A + w; x++) cells[y * n + x] = 1;
    return cells;
  }

  // Width in cells: a "1" is a single vertical line, 1 cell wide.
  // digit() returns the segment edges it switched on, to colour them.
  const width = d => (d === 1 ? 1 : 2);

  function digit({ n, right, down }, A, B, d) {
    const at = (x, y) => y * n + x;
    if (d === 1) {
      down[at(A, B)] = down[at(A, B + 1)] = 1;
      return [['down', at(A, B)], ['down', at(A, B + 1)]];
    }
    const on = SEGMENTS[d];
    const segs = {
      a: ['right', at(A, B)],         b: ['down', at(A + 1, B)],
      c: ['down', at(A + 1, B + 1)],  d: ['right', at(A, B + 2)],
      e: ['down', at(A, B + 1)],      f: ['down', at(A, B)],
      g: ['right', at(A, B + 1)],
    };
    const lines = [];
    for (const [name, [dir, i]] of Object.entries(segs)) {
      const set = on.includes(name);
      (dir === 'right' ? right : down)[i] = set;
      if (set) lines.push([dir, i]);
    }

    // A dot no segment touches (the 4's bottom-left, the 7's left side)
    // gets a wall running down, out through the clock's bottom edge into
    // the maze. Each of these dots had no wall before, so no loop forms.
    const loose = [];
    for (let y = B; y < B + 3; y++)
      for (let x = A; x < A + 2; x++) {
        const touched = right[at(x, y)] || (x > A && right[at(x - 1, y)]) ||
          (y < B + 2 && down[at(x, y)]) || (y > B && down[at(x, y - 1)]);
        if (!touched) loose.push(at(x, y));
      }
    for (const i of loose) down[i] = 1;
    return lines;
  }

  return { tree, pixels, check, block, digit, width };
})();
