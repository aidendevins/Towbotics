// A copy of rax/services/dashboard/static/space.mjs in the towbot repository, so that saved maps can be seen while the robot is off.
// Change it there first, then copy it here.
// The map in three dimensions: a small drawing program for WebGL, and what it draws. The page brings everything itself, so no library.
// Coordinates are those of the map: metres, x ahead and y left when the map began, z up from the floor.

const WALL = 0.9;                 // metres that walls are drawn high: low enough to look into the rooms from above
const TOP = [0.80, 0.84, 0.90], SIDE = [0.52, 0.58, 0.67], FLOOR = [0.17, 0.22, 0.29], ROBOT = [0.43, 0.63, 1];
const TAP = 0.25;                 // metres beside a thing that still count as on it
const FLOATS = 9;                 // of a corner: place, direction of its face, colour

// ----- shapes, as data -------------------------------------------------------------------------------
/** A box standing at (x, y, z), turned by yaw. [ahead, left, up] are its sizes, and z is its underside. */
export function box(out, [x, y, z], [ahead, left, up], yaw, colour, top = colour) {
  const cos = Math.cos(yaw), sin = Math.sin(yaw), a = ahead / 2, l = left / 2;
  const corner = (i, j, k) => [x + cos * i * a - sin * j * l, y + sin * i * a + cos * j * l, z + k * up];
  const face = (corners, normal, tint) => {
    const n = [cos * normal[0] - sin * normal[1], sin * normal[0] + cos * normal[1], normal[2]];
    for (const c of [0, 1, 2, 0, 2, 3]) out.push(...corner(...corners[c]), ...n, ...tint);
  };
  face([[-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]], [0, 0, 1], top);
  face([[1, -1, 0], [1, 1, 0], [1, 1, 1], [1, -1, 1]], [1, 0, 0], colour);
  face([[-1, 1, 0], [-1, -1, 0], [-1, -1, 1], [-1, 1, 1]], [-1, 0, 0], colour);
  face([[1, 1, 0], [-1, 1, 0], [-1, 1, 1], [1, 1, 1]], [0, 1, 0], colour);
  face([[-1, -1, 0], [1, -1, 0], [1, -1, 1], [-1, -1, 1]], [0, -1, 0], colour);
  return out;
}

/**
 * The walls and the floor of a map from its picture, as few long boxes: [{x, y, ahead, left}].
 * pixels: red, green, blue, alpha of each. The picture is drawn with x up and y to the left (chart() in services/live_view.py).
 */
export function pieces(pixels, wide, high, { cell, origin }) {
  const kind = (row, column) => { const at = 4 * (row * wide + column); return pixels[at + 3] < 128 ? 0 : pixels[at] > 128 ? 2 : 1; };
  const found = { walls: [], floor: [] };
  let open = new Map();
  for (let row = 0; row <= high; row++) {
    const next = new Map();
    for (let column = 0; row < high && column < wide;) {
      const what = kind(row, column), from = column;
      while (column < wide && kind(row, column) === what) column++;
      if (!what) continue;
      const key = `${what}:${from}:${column}`, one = open.get(key) || { what, from, to: column, first: row };  // as in the row above: one piece
      one.last = row;
      next.set(key, one);
      open.delete(key);
    }
    for (const { what, from, to, first, last } of open.values()) {
      found[what === 2 ? 'walls' : 'floor'].push({ x: origin[0] + (high - (first + last + 1) / 2) * cell, y: origin[1] + (wide - (from + to) / 2) * cell,
        ahead: (last - first + 1) * cell, left: (to - from) * cell });
    }
    open = next;
  }
  return found;
}

// ----- the map made clean ------------------------------------------------------------------------------
const PASSAGE = 0.3;              // metres: half of the narrowest way that still leads to another room, not out through a window
const STRUCTURE = 2.2;            // metres: what is longer and wider than this inside the rooms is part of the house, not furniture

/** The turn from the axes of the map to those of the walls, 0 to a quarter turn: that at which most of them stand in few lines. */
export function direction(places) {
  const some = places.filter((_, i) => i % Math.ceil(places.length / 1500) === 0);
  let best = [-1, 0];
  for (let degrees = 0; degrees < 90; degrees++) {
    const cos = Math.cos(degrees * Math.PI / 180), sin = Math.sin(degrees * Math.PI / 180), across = new Map(), along = new Map();
    for (const [x, y] of some) {
      const a = Math.round((x * cos + y * sin) * 20), b = Math.round((y * cos - x * sin) * 20);
      across.set(a, (across.get(a) || 0) + 1);
      along.set(b, (along.get(b) || 0) + 1);
    }
    let sharp = 0;
    for (const lines of [across, along]) for (const n of lines.values()) sharp += n * n;
    if (sharp > best[0]) best = [sharp, degrees * Math.PI / 180];
  }
  return best[1];
}

/** How many cells it is from each cell of a grid to the next one of the mask, over the corners too. */
function away(mask, m, n) {
  const far = new Uint16Array(m * n).fill(9999);
  const step = (i, j, ways) => {
    const at = i * n + j;
    if (mask[at]) { far[at] = 0; return; }
    for (const [di, dj] of ways) if (i + di >= 0 && i + di < m && j + dj >= 0 && j + dj < n) far[at] = Math.min(far[at], far[(i + di) * n + j + dj] + 1);
  };
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) step(i, j, [[-1, -1], [-1, 0], [-1, 1], [0, -1]]);
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) step(i, j, [[1, 1], [1, 0], [1, -1], [0, 1]]);
  return far;
}

/** The cells of a mask as few long boxes, like those of pieces(), along the walls. */
function strips(mask, { m, n, a0, b0, cell, turn }) {
  const out = [], cos = Math.cos(turn), sin = Math.sin(turn);
  let before = new Map();
  for (let i = 0; i <= m; i++) {
    const next = new Map();
    for (let j = 0; i < m && j < n; j++) {
      if (!mask[i * n + j]) continue;
      const from = j;
      while (j < n && mask[i * n + j]) j++;
      const one = before.get(`${from}:${j}`) || { from, to: j, first: i };
      one.last = i + 1;
      before.delete(`${from}:${j}`);
      next.set(`${from}:${j}`, one);
    }
    for (const { from, to, first, last } of before.values()) {
      const a = a0 + (first + last) / 2 * cell, b = b0 + (from + to) / 2 * cell;
      out.push({ x: a * cos - b * sin, y: a * sin + b * cos, ahead: (last - first) * cell, left: (to - from) * cell, yaw: turn });
    }
    before = next;
  }
  return out;
}

/**
 * The rooms without what the LiDAR saw through windows, with straight walls, and with whatever stands in them as blocks:
 * {turn, walls, floor: as from pieces(), but along the walls, blocks: [{at: [x, y, yaw], size: [ahead, left]}], grid: for divide()}. A guess,
 * for people to look at.
 */
export function tidy(pixels, wide, high, { cell, origin }) {
  const kind = (row, column) => { const at = 4 * (row * wide + column); return row < 0 || column < 0 || row >= high || column >= wide || pixels[at + 3] < 128 ? 0 : pixels[at] > 128 ? 2 : 1; };
  const walls = [], seen = [];
  for (let row = 0; row < high; row++) {
    for (let column = 0; column < wide; column++) {
      const what = kind(row, column), place = what && [origin[0] + (high - row - 0.5) * cell, origin[1] + (wide - column - 0.5) * cell];
      if (what) seen.push(place);
      if (what === 2) walls.push(place);
    }
  }
  const turn = walls.length ? direction(walls) : 0, cos = Math.cos(turn), sin = Math.sin(turn), margin = 14;
  if (!seen.length) return { turn, walls: [], floor: [], blocks: [], grid: null };
  // The same map again on a grid along the walls: i counts along the first of them, j to the left of it.
  let [a0, b0, a1, b1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of seen) {
    const a = x * cos + y * sin, b = y * cos - x * sin;
    a0 = Math.min(a0, a); a1 = Math.max(a1, a); b0 = Math.min(b0, b); b1 = Math.max(b1, b);
  }
  a0 -= margin * cell; b0 -= margin * cell;
  const m = Math.ceil((a1 - a0) / cell) + margin, n = Math.ceil((b1 - b0) / cell) + margin, all = m * n;
  const free = new Uint8Array(all), solid = new Uint8Array(all);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      const a = a0 + (i + 0.5) * cell, b = b0 + (j + 0.5) * cell, x = a * cos - b * sin, y = a * sin + b * cos;
      const what = kind(high - 1 - Math.floor((x - origin[0]) / cell), wide - 1 - Math.floor((y - origin[1]) / cell));
      free[i * n + j] = what === 1; solid[i * n + j] = what === 2;
    }
  }
  const map = (f) => { const out = new Uint8Array(all); for (let at = 0; at < all; at++) out[at] = f(at) ? 1 : 0; return out; };
  /** All that is at most r cells away, over the corners too, so that what is straight stays straight. */
  const grow = (mask, r) => { const far = away(mask, m, n); return map((at) => far[at] <= r); };
  const shrink = (mask, r) => { const out = grow(map((at) => !mask[at]), r); return map((at) => !out[at]); };
  /** The parts that hang together, each as a list of its cells, the largest first. */
  const parts = (mask) => {
    const left = Uint8Array.from(mask), found = [];
    for (let start = 0; start < all; start++) {
      if (!left[start]) continue;
      const part = [start];
      left[start] = 0;
      for (let k = 0; k < part.length; k++) {
        const j = part[k] % n;
        for (const at of [part[k] - n, part[k] + n, j ? part[k] - 1 : -1, j < n - 1 ? part[k] + 1 : -1]) if (at >= 0 && at < all && left[at]) { left[at] = 0; part.push(at); }
      }
      found.push(part);
    }
    return found.sort((p, q) => q.length - p.length);
  };
  const only = (cells) => { const out = new Uint8Array(all); for (const at of cells) out[at] = 1; return out; };
  const r = Math.round(PASSAGE / cell), core = parts(shrink(free, r))[0];
  if (!core) return { turn, walls: [], floor: [], blocks: [], grid: null };
  const inside = grow(only(core), r), open = map((at) => inside[at] && free[at]);
  const outside = only(parts(map((at) => !open[at])).find((part) => part.includes(0)));
  const smooth = Math.round(0.2 / cell);
  const shape = grow(shrink(shrink(grow(map((at) => !outside[at]), smooth), smooth), smooth), smooth);  // no notches, then no bumps
  const near = grow(solid, Math.round(0.3 / cell)), ring = grow(shape, Math.max(1, Math.round(0.1 / cell)));
  const boundary = parts(map((at) => ring[at] && !shape[at] && near[at])).filter((part) => part.length * cell > 0.6).flat();
  const things = grow(map((at) => shape[at] && !open[at]), 1), blocks = [], structure = [];
  for (const part of parts(map((at) => things[at] && shape[at]))) {
    const is = part.map((at) => Math.floor(at / n)), js = part.map((at) => at % n), low = (v) => v.reduce((p, q) => Math.min(p, q)), top = (v) => v.reduce((p, q) => Math.max(p, q)) + 1;
    const [i0, i1, j0, j1] = [low(is) + 1, top(is) - 1, low(js) + 1, top(js) - 1], size = [(i1 - i0) * cell, (j1 - j0) * cell];
    if (Math.min(...size) > STRUCTURE) { structure.push(...part); continue; }
    if (Math.min(...size) < 0.2 || Math.max(...size) < 0.3) continue;  // a speck, or a wall that isn't quite straight
    const a = a0 + (i0 + i1) / 2 * cell, b = b0 + (j0 + j1) / 2 * cell;
    blocks.push({ at: [a * cos - b * sin, a * sin + b * cos, turn], size });
  }
  const house = shrink(grow(only(structure), 2), 2);
  const place = { m, n, a0, b0, cell, turn }, floor = map((at) => shape[at] && !house[at]);
  return { turn, walls: [...strips(only(boundary), place), ...strips(house, place)], floor: strips(floor, place), blocks, grid: { ...place, floor, open, solid } };
}

const REACH = 5;                  // metres on foot from the nearest spot of a room that still belong to it
const DOOR = 0.55;                // metres: where walls or furniture are nearer than this on both sides, there may be a doorway
const LONELY = 1.5;               // metres round a spot in which most others must be of its own room

/**
 * The floor of tidy() divided among the rooms, each known by spots that are in it: [{id, spots: [[x, y]]}].
 * Returns {areas: [{id, floor: as from tidy(), middle: [x, y], size: m²}], rest: the floor of no room, at([x, y]): the id of the room there or null}.
 * Every place belongs to the room whose spot is nearest on foot. Doorways count as long ways, so that the borders fall there. In an open floor
 * plan nothing marks a border: it is half way between the spots of the two rooms.
 */
export function divide({ grid }, rooms) {
  if (!grid) return { areas: [], rest: [], at: () => null };
  const { m, n, a0, b0, cell, turn, floor, open, solid } = grid, all = m * n, cos = Math.cos(turn), sin = Math.sin(turn);
  const cellOf = ([x, y]) => {
    const i = Math.floor((x * cos + y * sin - a0) / cell), j = Math.floor((y * cos - x * sin - b0) / cell);
    return i >= 0 && i < m && j >= 0 && j < n ? i * n + j : -1;
  };
  const spots = rooms.flatMap(({ id, spots: some }, room) => some.map((at) => ({ id, room, at })));
  const likely = spots.filter((one) => {  // the robot believed for a while to be still in the room before
    const near = spots.filter((other) => other !== one && Math.hypot(other.at[0] - one.at[0], other.at[1] - one.at[1]) < LONELY);
    return near.length < 3 || near.filter((other) => other.room === one.room).length * 3 >= near.length;
  });
  const kept = spots.filter((one) => likely.includes(one) || !likely.some((other) => other.room === one.room));  // a small room may have only this one
  const wide = away(Uint8Array.from(floor, (v, at) => (v && open[at] ? 0 : 1)), m, n), narrow = DOOR / cell;
  const owner = new Int16Array(all).fill(-1), cost = new Float64Array(all).fill(Infinity), steps = new Float32Array(all), queue = [];
  const offer = (at, room, much, far) => {
    if (much >= cost[at]) return;
    cost[at] = much; owner[at] = room; steps[at] = far;
    (queue[Math.floor(much)] ||= []).push([at, much]);
  };
  for (const { room, at } of kept) { const here = cellOf(at); if (here >= 0 && floor[here]) offer(here, room, 0, 0); }
  for (let turnOf = 0; turnOf < queue.length; turnOf++) {
    for (let k = 0; k < (queue[turnOf]?.length || 0); k++) {
      const [at, much] = queue[turnOf][k], j = at % n;
      if (much > cost[at]) continue;
      for (const [di, dj, long] of [[-1, 0, 1], [1, 0, 1], [0, -1, 1], [0, 1, 1], [-1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [1, 1, Math.SQRT2]]) {
        const next = at + di * n + dj;
        if (next < 0 || next >= all || j + dj < 0 || j + dj >= n || !floor[next] || (steps[at] + long) * cell > REACH) continue;
        offer(next, owner[at], much + long * (solid[next] ? 60 : !open[next] ? 8 : wide[next] < narrow ? 6 : 1), steps[at] + long);
      }
    }
  }
  const areas = rooms.map(({ id }, room) => {
    const mine = Uint8Array.from(owner, (v) => (v === room ? 1 : 0)), deep = away(Uint8Array.from(mine, (v, at) => (v && open[at] ? 0 : 1)), m, n);
    let count = 0, i = 0, j = 0, most = 0;
    for (let at = 0; at < all; at++) if (mine[at]) { count += 1; i += Math.floor(at / n); j += at % n; most = Math.max(most, deep[at]); }
    let best = [Infinity, 0];  // well inside, where nothing stands, and there as near to the centre as possible
    for (let at = 0; at < all; at++) {
      if (!mine[at] || deep[at] < most * 0.7) continue;
      const off = Math.hypot(Math.floor(at / n) - i / count, at % n - j / count);
      if (off < best[0]) best = [off, at];
    }
    const a = a0 + (Math.floor(best[1] / n) + 0.5) * cell, b = b0 + (best[1] % n + 0.5) * cell;
    return { id, floor: strips(mine, grid), middle: [a * cos - b * sin, a * sin + b * cos], size: count * cell * cell };
  }).filter((area) => area.size > 0.3);
  const shown = new Set(areas.map((area) => area.id)), idOf = (at) => { const id = owner[at] >= 0 ? rooms[owner[at]].id : null; return shown.has(id) ? id : null; };
  return { areas, rest: strips(Uint8Array.from(floor, (v, at) => (v && idOf(at) === null ? 1 : 0)), grid), at: (place) => { const here = cellOf(place); return here < 0 ? null : idOf(here); } };
}

const TILE = 0.16, TILES = 24;    // metres of one step of a block, and how many at most along each side
const STEP = 0.08;                // metres between two heights of a block
const LOWEST = 0.12, HIGHEST = 1.9;  // metres up: between these, points of the scan belong to what stands there
const ENOUGH = 3;                 // points that say how high one step is
const middle = (values) => values.sort((p, q) => p - q)[values.length >> 1];
const glow = (c) => c.map((v, i) => Math.min(1, v * 0.55 + [0.55, 0.4, 0.05][i]));

/** The scan sorted by place, so that shaped() finds what stands somewhere. points: as from cloud() or surface() without photos */
export function relief({ count, places, colours }) {
  const cells = new Map();
  for (let i = 0; i < count; i++) {
    const z = places[3 * i + 2];
    if (z < LOWEST || z > HIGHEST) continue;
    const key = `${Math.floor(places[3 * i] * 2)}:${Math.floor(places[3 * i + 1] * 2)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(i);
  }
  return { cells, places, colours };
}

/**
 * How high a thing is, by the scan, and its colour, both made simple: {rows, columns, ups: metres for each step of it, up: of all, colour}, or null if
 * the scan shows too little there. The camera is low, so it sees the sides and not the top: what it didn't see is as high as what is beside it.
 */
export function shaped({ at: [x, y, yaw], size: [ahead, left] }, { cells, places, colours }) {
  const rows = Math.max(1, Math.min(TILES, Math.round(ahead / TILE))), columns = Math.max(1, Math.min(TILES, Math.round(left / TILE)));
  const cos = Math.cos(yaw), sin = Math.sin(yaw), far = Math.hypot(ahead, left) / 2 + 0.1, tiles = Array.from({ length: rows * columns }, () => []), tints = [[], [], []];
  for (let i = Math.floor((x - far) * 2); i <= Math.floor((x + far) * 2); i++) {
    for (let j = Math.floor((y - far) * 2); j <= Math.floor((y + far) * 2); j++) {
      for (const n of cells.get(`${i}:${j}`) || []) {
        const dx = places[3 * n] - x, dy = places[3 * n + 1] - y, a = (dx * cos + dy * sin) / ahead + 0.5, l = (dy * cos - dx * sin) / left + 0.5;
        if (a < -0.06 / ahead || a > 1 + 0.06 / ahead || l < -0.06 / left || l > 1 + 0.06 / left) continue;  // its sides may lie a little outside
        tiles[Math.min(rows - 1, Math.max(0, Math.floor(a * rows))) * columns + Math.min(columns - 1, Math.max(0, Math.floor(l * columns)))].push(places[3 * n + 2]);
        for (const c of [0, 1, 2]) tints[c].push(colours[3 * n + c] / 255);
      }
    }
  }
  let ups = tiles.map((all) => (all.length < ENOUGH ? 0 : all.sort((p, q) => p - q)[Math.floor(all.length * 0.92)]));
  const known = ups.filter(Boolean);
  if (known.length < Math.min(3, ups.length)) return null;
  const round = (at, what) => { const out = [], i = Math.floor(at / columns), j = at % columns; for (let a = Math.max(0, i - 1); a <= Math.min(rows - 1, i + 1); a++) for (let b = Math.max(0, j - 1); b <= Math.min(columns - 1, j + 1); b++) if (what[a * columns + b]) out.push(what[a * columns + b]); return out; };
  for (let k = 0; k < TILES && ups.some((v) => !v); k++) { const before = ups; ups = before.map((v, at) => { if (v) return v; const near = round(at, before); return near.length ? middle(near) : 0; }); }
  for (let k = 0; k < 2; k++) { const before = ups; ups = before.map((_, at) => middle(round(at, before))); }  // no single spikes
  const mean = tints.map(middle), grey = (mean[0] + mean[1] + mean[2]) / 3;
  return { rows, columns, ups: ups.map((v) => Math.max(1, Math.round(v / STEP)) * STEP), up: known.sort((p, q) => p - q)[Math.floor(known.length * 0.8)],
    colour: mean.map((v) => Math.min(0.82, 0.2 + 0.75 * (grey + (v - grey) * 1.15))) };
}

/** A block that nobody has named yet. shape: see shaped(). Without one it has the same height everywhere. */
export function unnamed({ at, size }, chosen = false, shape = null) {
  const tint = (c) => (chosen ? [0.95, 0.68, 0.2] : c);
  if (!shape) return box([], [at[0], at[1], 0], [size[0], size[1], 0.45], at[2], tint([0.45, 0.5, 0.58]));
  const { rows, columns, ups, colour } = shape, cos = Math.cos(at[2]), sin = Math.sin(at[2]), a = size[0] / rows, l = size[1] / columns, out = [], done = new Uint8Array(ups.length);
  for (let i = 0; i < rows; i++) {
    for (let j = 0; j < columns; j++) {  // steps of one height are one box
      const up = ups[i * columns + j], same = (p, q) => !done[p * columns + q] && Math.abs(ups[p * columns + q] - up) < 0.01;
      if (!same(i, j)) continue;
      let to = j + 1, last = i + 1;
      while (to < columns && same(i, to)) to++;
      while (last < rows && Array.from({ length: to - j }, (_, k) => k + j).every((q) => same(last, q))) last++;
      for (let p = i; p < last; p++) done.fill(1, p * columns + j, p * columns + to);
      const da = ((i + last) / 2 - rows / 2) * a, dl = ((j + to) / 2 - columns / 2) * l;
      box(out, [at[0] + cos * da - sin * dl, at[1] + sin * da + cos * dl, 0], [(last - i) * a, (to - j) * l, up], at[2], tint(colour.map((v) => v * 0.86)), tint(colour));
    }
  }
  return out;
}

/** Those blocks where no thing is known: neither has its middle inside the other. */
export function free(blocks, things) {
  const holds = (one, [x, y]) => {
    const dx = x - one.at[0], dy = y - one.at[1], cos = Math.cos(one.at[2]), sin = Math.sin(one.at[2]);
    return Math.abs(dx * cos + dy * sin) < one.size[0] / 2 && Math.abs(dy * cos - dx * sin) < one.size[1] / 2;
  };
  return blocks.filter((block) => !things.some((thing) => holds(block, thing.at) || holds(thing, block.at)));
}

/** The floor alone. It lies a little low, so that it doesn't flicker through the floor of the scan. */
export function ground({ floor }, colour = FLOOR, out = []) {
  for (const { x, y, ahead, left, yaw = 0 } of floor) box(out, [x, y, -0.07], [ahead, left, 0.02], yaw, colour);
  return out;
}

export function standing({ walls }, up = WALL) {
  const out = [];
  for (const { x, y, ahead, left, yaw = 0 } of walls) box(out, [x, y, 0], [ahead, left, up], yaw, SIDE, TOP);
  return out;
}

export function robot([x, y, yaw], body) {
  const long = body.front + body.rear, middle = (body.front - body.rear) / 2, at = (a) => [x + Math.cos(yaw) * a, y + Math.sin(yaw) * a];
  const out = box([], [...at(middle), 0.05], [long, 2 * body.half, 0.12], yaw, ROBOT);
  box(out, [...at(0), 0.17], [0.09, 0.09, 0.05], yaw, [0.1, 0.12, 0.15]);
  return box(out, [...at(body.front - 0.05), 0.17], [0.06, 0.24, 0.05], yaw, [1, 0.71, 0.18]);  // which end is the front
}

// ----- things that Towbot recognised, as simple models ------------------------------------------------
const WOOD = [0.62, 0.44, 0.29], CLOTH = [0.42, 0.52, 0.68], WHITE = [0.86, 0.88, 0.9], DARK = [0.2, 0.22, 0.26], GREEN = [0.32, 0.58, 0.35], STONE = [0.66, 0.67, 0.7];
const legs = (thick, up, inset = 0.5 - thick / 2) => [[inset, inset], [inset, -inset], [-inset, inset], [-inset, -inset]].map(([a, l]) => [a, l, 0, thick, thick, up, 'leg']);

/** Of each kind: the words that name it, its usual height, its colour, and its parts [ahead, left, up, ahead, left, up], as shares of its size. */
export const KINDS = {
  chair: [/chair|stool|seat/, 0.9, WOOD, [...legs(0.1, 0.45), [0, 0, 0.45, 1, 1, 0.07], [0.45, 0, 0.5, 0.1, 1, 0.5]]],
  sofa: [/couch|sofa|settee|loveseat/, 0.8, CLOTH, [[0, 0, 0.05, 1, 1, 0.45], [0.4, 0, 0.5, 0.2, 1, 0.5], [0, 0.46, 0.5, 1, 0.08, 0.22], [0, -0.46, 0.5, 1, 0.08, 0.22]]],
  bed: [/\bbed\b|mattress/, 0.6, WHITE, [[0, 0, 0, 1, 1, 0.35, WOOD], [0, 0, 0.35, 0.98, 0.98, 0.35], [0.4, 0, 0.7, 0.16, 0.8, 0.15], [0.49, 0, 0, 0.03, 1, 1, WOOD]]],
  table: [/table|desk/, 0.74, WOOD, [...legs(0.07, 0.94), [0, 0, 0.94, 1, 1, 0.06]]],
  island: [/island|counter|cabinet|dresser|sideboard|drawer|buffet/, 0.92, WOOD, [[0, 0, 0, 0.94, 0.94, 0.94], [0, 0, 0.94, 1, 1, 0.06, STONE]]],
  shelf: [/shel(f|ves)|bookcase|bookshelf|wardrobe|closet/, 1.8, WOOD, [[0, 0.48, 0, 1, 0.04, 1], [0, -0.48, 0, 1, 0.04, 1], ...[0, 0.25, 0.5, 0.75, 0.97].map((up) => [0, 0, up, 1, 1, 0.03])]],
  fridge: [/fridge|refrigerator|freezer|oven|stove|washer|dryer|dishwasher/, 1.6, WHITE, [[0, 0, 0, 1, 1, 1], [-0.52, 0.35, 0.3, 0.04, 0.04, 0.4, DARK]]],
  screen: [/\btv\b|television|monitor|screen/, 1.2, DARK, [[0, 0, 0, 1, 0.4, 0.05], [0, 0, 0.05, 0.2, 0.06, 0.35], [0, 0, 0.4, 0.2, 1, 0.6]]],
  plant: [/plant|tree|flower/, 1.1, GREEN, [[0, 0, 0, 0.5, 0.5, 0.3, WOOD], [0, 0, 0.3, 0.1, 0.1, 0.2, WOOD], [0, 0, 0.45, 0.9, 0.9, 0.3], [0, 0, 0.75, 0.6, 0.6, 0.25]]],
  lamp: [/lamp|light/, 1.5, WHITE, [[0, 0, 0, 0.7, 0.7, 0.03, DARK], [0, 0, 0.03, 0.12, 0.12, 0.75, DARK], [0, 0, 0.78, 1, 1, 0.22]]],
  stairs: [/stair|\bsteps?\b/, 0.7, WOOD, [0, 1, 2, 3].map((n) => [-0.375 + n * 0.25, 0, 0, 0.25, 1, (n + 1) / 4])],
  door: [/\bdoor\b/, 2, WOOD, [[0, 0, 0, 1, 1, 1]]],
  flat: [/rug|carpet|\bmat\b|cable|cord|sill|threshold|wire|tile|hose/, 0.03, [0.7, 0.4, 0.42], [[0, 0, 0, 1, 1, 1]]],
  box: [/./, 0.5, [0.72, 0.6, 0.42], [[0, 0, 0, 1, 1, 1]]],
};

/** The kind of a thing by its name; a box for whatever has no model. */
export const kindOf = (label) => Object.keys(KINDS).find((kind) => KINDS[kind][0].test(String(label || ' ').toLowerCase())) || 'box';

/** The model of {label, at: [x, y, yaw], size: [ahead, left]}. With its shape, see shaped(), it is as high as the real one and has its colour. */
export function model(thing, chosen = false, shape = null) {
  const kind = kindOf(thing.label), [, usual, paint, parts] = KINDS[kind], [x, y, yaw] = thing.at, [ahead, left] = thing.size, out = [];
  if (shape && kind === 'box') return unnamed(thing, chosen, shape);
  const real = shape && kind !== 'flat' && kind !== 'door', up = real ? Math.max(usual * 0.65, Math.min(usual * 1.35, shape.up)) : usual, colour = real ? shape.colour : paint;
  const cos = Math.cos(yaw), sin = Math.sin(yaw);
  for (const [a, l, z, pa, pl, pz, tint] of parts) {
    const da = a * ahead, dl = l * left;
    box(out, [x + cos * da - sin * dl, y + sin * da + cos * dl, z * up], [pa * ahead, pl * left, pz * up], yaw, chosen ? glow(Array.isArray(tint) ? tint : colour) : Array.isArray(tint) ? tint : colour);
  }
  return out;
}

/** The points of the depth camera's scan: {size, places, colours} for the drawing. See services/scan3d.py for the format. */
export function cloud(buffer) {
  const [count, cell] = [new Uint32Array(buffer, 0, 1)[0], new Float32Array(buffer, 4, 1)[0]];
  if (buffer.byteLength !== 8 + 9 * count) throw new Error('not a scan');
  const cells = new Int16Array(buffer, 8, 3 * count), places = new Float32Array(3 * count);
  for (let i = 0; i < places.length; i++) places[i] = (cells[i] + 0.5) * cell;
  return { count, cell, places, colours: new Uint8Array(buffer, 8 + 6 * count, 3 * count) };
}

/**
 * The surface of a full 3D scan: {count, places, colours, corners} for the drawing, and with photos on it also {uv, pages: [ImageBitmap], parts:
 * [[from, how many] of `corners`, those without a photo first, then those of each page]}. See pack() in services/full_scan.py for the format.
 */
export async function surface(buffer) {
  const head = new DataView(buffer), photos = head.getUint32(0, true) === 0x32534254, pages = [];
  let packed = buffer;
  if (photos) {
    const size = head.getUint32(4, true), many = head.getUint32(8, true);
    let at = 12 + 4 * many + size;
    packed = buffer.slice(12 + 4 * many, at);
    for (let n = 0; n < many; n++) { const long = head.getUint32(12 + 4 * n, true); pages.push(new Blob([buffer.slice(at, at + long)], { type: 'image/jpeg' })); at += long; }
    if (many > 8 || at !== buffer.byteLength) throw new Error('not a surface');
  }
  const raw = await new Response(new Blob([packed]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
  const [mark, count, faces] = new Uint32Array(raw, 0, 3), step = new Float32Array(raw, 12, 1)[0], long = 16 + 9 * count + 16 * faces;
  if (mark !== (photos ? 0x32474254 : 0x31534254) || raw.byteLength !== long + (photos ? 4 * (pages.length + 1) + 4 * count : 0)) throw new Error('not a surface');
  const steps = new Int16Array(raw, 16, 3 * count), tints = new Uint8Array(raw, 16 + 6 * count, 3 * count);
  const four = new DataView(raw, 16 + 9 * count), places = new Float32Array(3 * count), colours = new Uint8Array(3 * count), corners = new Uint32Array(6 * faces);
  for (let n = 0; n < 3; n++) {
    for (let i = 0, at = 0, tint = 0; i < count; i++) {
      places[3 * i + n] = (at += steps[n * count + i]) * step;
      colours[3 * i + n] = tint += tints[n * count + i];
    }
  }
  const part = (n, i) => four.getInt32(4 * (n * faces + i), true);
  for (let i = 0, a = 0; i < faces; i++) {
    a += part(0, i);
    corners.set([a, a + part(1, i), a + part(2, i), a, a + part(2, i), a + part(3, i)], 6 * i);
  }
  for (let i = 0; i < corners.length; i++) if (corners[i] >= count) throw new Error('not a surface');
  if (!photos) return { count, places, colours, corners };
  const rest = new DataView(raw, long), uv = new Uint16Array(2 * count), parts = [];
  for (let n = 0, from = 0; n <= pages.length; n++) { const many = 6 * rest.getUint32(4 * n, true); parts.push([from, many]); from += many; }
  for (let n = 0; n < 2; n++) for (let i = 0, at = 0; i < count; i++) uv[2 * i + n] = at += rest.getUint16(4 * (pages.length + 1) + 2 * (n * count + i), true);
  const small = globalThis.matchMedia?.('(pointer: coarse)').matches;  // a phone has less room for pictures: half the size each way
  const open = async (page) => { const full = await createImageBitmap(page); if (!small) return full; const less = await createImageBitmap(full, { resizeWidth: full.width >> 1, resizeHeight: full.height >> 1, resizeQuality: 'medium' }); full.close(); return less; };
  return { count, places, colours, corners, uv, parts, pages: await Promise.all(pages.map(open)) };
}

// ----- looking at it ----------------------------------------------------------------------------------
/** 4 × 4 matrix, columns first, from the eye that looks from `distance` at `middle`: turn round it, tilt above the floor (radians). */
export function eye({ middle, distance, turn, tilt }, across) {
  const ct = Math.cos(turn), st = Math.sin(turn), ci = Math.cos(tilt), si = Math.sin(tilt), lens = 1 / Math.tan(0.4), near = 0.05, far = 200;
  const right = [st, -ct, 0], up = [si * ct, si * st, ci], back = [-ci * ct, -ci * st, si];  // turn 0: x of the map points up in the picture
  const from = [0, 1, 2].map((i) => middle[i] + back[i] * distance), dot = (a) => -(a[0] * from[0] + a[1] * from[1] + a[2] * from[2]);
  const depth = (far + near) / (near - far), w = 2 * far * near / (near - far), out = [];
  for (let i = 0; i < 3; i++) out.push(right[i] * lens / across, up[i] * lens, back[i] * depth, -back[i]);
  out.push(dot(right) * lens / across, dot(up) * lens, dot(back) * depth + w, -dot(back));
  return out;
}

/** Where the line of sight through (across, down), 0 to 1 of the picture, meets the floor: [x, y] or null. */
export function floorAt(view, across, down, shape) {
  const { middle, distance, turn, tilt } = view, ct = Math.cos(turn), st = Math.sin(turn), ci = Math.cos(tilt), si = Math.sin(tilt), wide = Math.tan(0.4);
  const a = (2 * across - 1) * wide * shape, b = (1 - 2 * down) * wide;
  const from = [middle[0] - ci * ct * distance, middle[1] - ci * st * distance, middle[2] + si * distance];
  const to = [ci * ct + a * st + b * si * ct, ci * st - a * ct + b * si * st, -si + b * ci];
  if (to[2] > -1e-3) return null;
  const far = -from[2] / to[2];
  return [from[0] + to[0] * far, from[1] + to[1] * far];
}

/** The thing at a place on the floor, the smallest if there are several, or null. */
export function thingAt(things, [x, y]) {
  return things.filter(({ at, size }) => {
    const dx = x - at[0], dy = y - at[1], cos = Math.cos(at[2]), sin = Math.sin(at[2]);
    return Math.abs(dx * cos + dy * sin) < size[0] / 2 + TAP && Math.abs(dy * cos - dx * sin) < size[1] / 2 + TAP;
  }).sort((a, b) => a.size[0] * a.size[1] - b.size[0] * b.size[1])[0] || null;
}

/** Where a place [x, y, z] is in the picture: [across, down] from 0 to 1, or null if it is behind the eye. */
export function seenAt(matrix, [x, y, z]) {
  const row = (n) => matrix[n] * x + matrix[4 + n] * y + matrix[8 + n] * z + matrix[12 + n], w = row(3);
  return w > 0.05 ? [(1 + row(0) / w) / 2, (1 - row(1) / w) / 2] : null;
}

const SOLID = [`attribute vec3 place, normal, colour; uniform mat4 view; varying vec3 tint;
void main() { gl_Position = view * vec4(place, 1.0); float light = 0.62 + 0.38 * max(0.0, dot(normal, normalize(vec3(-0.35, 0.5, 0.8)))); tint = colour * light; }`,
`precision mediump float; varying vec3 tint; void main() { gl_FragColor = vec4(tint, 1.0); }`];
const POINTS = [`attribute vec3 place, colour; uniform mat4 view; uniform float size; varying vec3 tint;
void main() { gl_Position = view * vec4(place, 1.0); gl_PointSize = clamp(size / gl_Position.w, 1.0, 40.0); tint = colour; }`,
`precision mediump float; varying vec3 tint; void main() { gl_FragColor = vec4(tint, 1.0); }`];

const SKIN = [`attribute vec3 place, colour; attribute vec2 uv; uniform mat4 view; varying vec3 more; varying vec2 at;
void main() { gl_Position = view * vec4(place, 1.0); more = colour - 128.0 / 255.0; at = uv; }`,
`precision mediump float; uniform sampler2D page; varying vec3 more; varying highp vec2 at; void main() { gl_FragColor = vec4(texture2D(page, at).rgb + more, 1.0); }`];

/** Draws solids and points into a canvas, and lets one turn, move and enlarge the view. tap(across, down): somebody tapped there. */
export class Space {
  constructor(canvas, { tap = null, painted = null } = {}) {
    Object.assign(this, { canvas, tap, painted, layers: new Map(), points: null, view: { middle: [0, 0, 0], distance: 8, turn: 0, tilt: 0.95 }, due: false });
    canvas.style.touchAction = 'none';
    canvas.addEventListener('webglcontextlost', (event) => { event.preventDefault(); this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => { this.begin(); for (const layer of this.layers.values()) layer.new = true; if (this.points) this.points.new = true; this.draw(); });
    this.begin();
    this.listen();
  }

  begin() {
    const gl = this.gl = this.canvas.getContext('webgl', { antialias: true });
    if (!gl) return;
    const program = ([vertex, fragment]) => {
      const made = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(made, shader);
      }
      gl.linkProgram(made);
      return made;
    };
    this.solid = program(SOLID);
    this.dots = program(POINTS);
    this.skin = program(SKIN);
    gl.enable(gl.DEPTH_TEST);
    gl.clearColor(0.063, 0.082, 0.11, 1);
  }

  get works() { return Boolean(this.gl); }

  /** What to draw under a name; null takes it away. */
  put(name, numbers) {
    const old = this.layers.get(name);
    if (!numbers) { if (old?.buffer) this.gl?.deleteBuffer(old.buffer); this.layers.delete(name); } else this.layers.set(name, { ...old, numbers: new Float32Array(numbers), new: true });
    this.draw();
  }

  /** The points of cloud(), or the surface of surface(). */
  putCloud(points) {
    for (const buffer of [this.points?.place, this.points?.colour, this.points?.order, this.points?.where]) if (buffer) this.gl?.deleteBuffer(buffer);
    for (const page of this.points?.textures || []) this.gl?.deleteTexture(page);
    this.points = points && { ...points, new: true };
    this.draw();
  }

  /** Look at all of something: its corners [[x, y], [x, y]]. */
  fit([[x0, y0], [x1, y1]]) {
    Object.assign(this.view, { middle: [(x0 + x1) / 2, (y0 + y1) / 2, 0], distance: Math.max(3, 1.25 * Math.hypot(x1 - x0, y1 - y0)), turn: 0, tilt: 0.95 });
    this.draw();
  }

  draw() {
    if (this.due) return;
    this.due = true;
    requestAnimationFrame(() => { this.due = false; this.paint(); });
  }

  paint() {
    const { gl, canvas } = this;
    if (!gl || !canvas.clientWidth) return;
    const wide = Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio || 1)), high = Math.round(wide * canvas.clientHeight / canvas.clientWidth);
    if (canvas.width !== wide || canvas.height !== high) [canvas.width, canvas.height] = [wide, high];
    gl.viewport(0, 0, wide, high);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const matrix = eye(this.view, wide / high);
    const attribute = (program, name, size, type, normal, stride, offset) => {
      const at = gl.getAttribLocation(program, name);
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, size, type, normal, stride, offset);
    };
    gl.useProgram(this.solid);
    gl.uniformMatrix4fv(gl.getUniformLocation(this.solid, 'view'), false, matrix);
    for (const layer of this.layers.values()) {
      if (layer.new) {
        layer.buffer = layer.buffer && gl.isBuffer(layer.buffer) ? layer.buffer : gl.createBuffer();
        gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
        gl.bufferData(gl.ARRAY_BUFFER, layer.numbers, gl.STATIC_DRAW);
        layer.new = false;
      }
      gl.bindBuffer(gl.ARRAY_BUFFER, layer.buffer);
      ['place', 'normal', 'colour'].forEach((name, i) => attribute(this.solid, name, 3, gl.FLOAT, false, 4 * FLOATS, 12 * i));
      gl.drawArrays(gl.TRIANGLES, 0, layer.numbers.length / FLOATS);
    }
    const p = this.points;
    if (p?.count) {
      if (p.new) {
        const load = (data, kind) => { const buffer = gl.createBuffer(); gl.bindBuffer(kind, buffer); gl.bufferData(kind, data, gl.STATIC_DRAW); return buffer; };
        [p.place, p.colour] = [p.places, p.colours].map((data) => load(data, gl.ARRAY_BUFFER));
        p.order = p.corners && gl.getExtension('OES_element_index_uint') && load(p.corners, gl.ELEMENT_ARRAY_BUFFER);
        p.where = p.uv && load(p.uv, gl.ARRAY_BUFFER);
        p.textures = p.uv && p.pages.map((page) => this.picture(page));
        p.new = false;
      }
      gl.useProgram(this.dots);
      gl.uniformMatrix4fv(gl.getUniformLocation(this.dots, 'view'), false, matrix);
      gl.uniform1f(gl.getUniformLocation(this.dots, 'size'), 1.35 * (p.cell || 0.02) * high / (2 * Math.tan(0.4)));
      gl.bindBuffer(gl.ARRAY_BUFFER, p.place);
      attribute(this.dots, 'place', 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, p.colour);
      attribute(this.dots, 'colour', 3, gl.UNSIGNED_BYTE, true, 0, 0);
      if (p.order) {  // from behind a surface isn't drawn, so one looks into the rooms through the walls in front
        gl.enable(gl.CULL_FACE);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, p.order);
        gl.drawElements(gl.TRIANGLES, p.uv ? p.parts[0][1] : p.corners.length, gl.UNSIGNED_INT, 0);
        if (p.uv) {
          gl.useProgram(this.skin);
          gl.uniformMatrix4fv(gl.getUniformLocation(this.skin, 'view'), false, matrix);
          gl.bindBuffer(gl.ARRAY_BUFFER, p.place);
          attribute(this.skin, 'place', 3, gl.FLOAT, false, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, p.colour);
          attribute(this.skin, 'colour', 3, gl.UNSIGNED_BYTE, true, 0, 0);
          gl.bindBuffer(gl.ARRAY_BUFFER, p.where);
          attribute(this.skin, 'uv', 2, gl.UNSIGNED_SHORT, true, 0, 0);
          p.textures.forEach((page, n) => {
            gl.bindTexture(gl.TEXTURE_2D, page);
            gl.drawElements(gl.TRIANGLES, p.parts[n + 1][1], gl.UNSIGNED_INT, 4 * p.parts[n + 1][0]);
          });
        }
        gl.disable(gl.CULL_FACE);
      } else gl.drawArrays(gl.POINTS, 0, p.count);
    }
    this.painted?.();
  }

  /** A page of photos on the graphics card. */
  picture(page) {
    const { gl } = this, made = gl.createTexture(), most = gl.getParameter(gl.MAX_TEXTURE_SIZE);
    let image = page;
    if (Math.max(page.width, page.height) > most) {
      image = document.createElement('canvas');
      [image.width, image.height] = [Math.min(most, page.width), Math.min(most, page.height)];
      image.getContext('2d').drawImage(page, 0, 0, image.width, image.height);
    }
    gl.bindTexture(gl.TEXTURE_2D, made);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, image);
    for (const [what, how] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, what, how);
    return made;
  }

  // ----- hands ------------------------------------------------------------------------------------------
  listen() {
    const { canvas, view } = this, held = new Map();
    let far = 0, last = null;
    const middle = () => { const all = [...held.values()]; return [all.reduce((s, p) => s + p[0], 0) / all.length, all.reduce((s, p) => s + p[1], 0) / all.length]; };
    const spread = () => { const [a, b] = [...held.values()]; return b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0; };
    const limits = () => { view.tilt = Math.max(0.08, Math.min(Math.PI / 2, view.tilt)); view.distance = Math.max(0.8, Math.min(80, view.distance)); this.draw(); };
    const slide = (dx, dy) => {
      const step = view.distance / canvas.clientHeight * 0.85, ct = Math.cos(view.turn), st = Math.sin(view.turn);
      view.middle[0] += (-dx * st + dy * ct) * step;
      view.middle[1] += (dx * ct + dy * st) * step;
    };
    canvas.addEventListener('pointerdown', (event) => {
      canvas.setPointerCapture(event.pointerId);
      held.set(event.pointerId, [event.clientX, event.clientY]);
      if (held.size === 1) far = 0; else far = Infinity;
      last = [middle(), spread()];
    });
    canvas.addEventListener('pointermove', (event) => {
      if (!held.has(event.pointerId)) return;
      held.set(event.pointerId, [event.clientX, event.clientY]);
      const now = [middle(), spread()], dx = now[0][0] - last[0][0], dy = now[0][1] - last[0][1];
      far += Math.hypot(dx, dy);
      if (far < 5) return;
      if (held.size > 1) {
        slide(dx, dy);
        if (now[1] && last[1]) view.distance *= last[1] / now[1];
      } else if (event.shiftKey || event.buttons & 6) slide(dx, dy);
      else { view.turn += dx * 0.008; view.tilt += dy * 0.006; }
      last = now;
      limits();
    });
    const release = (event) => {
      if (!held.delete(event.pointerId)) return;
      if (!held.size && far < 5 && event.type === 'pointerup') {
        const frame = canvas.getBoundingClientRect();
        this.tap?.((event.clientX - frame.left) / frame.width, (event.clientY - frame.top) / frame.height);
      }
      if (held.size) last = [middle(), spread()];
    };
    for (const name of ['pointerup', 'pointercancel']) canvas.addEventListener(name, release);
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('wheel', (event) => { event.preventDefault(); view.distance *= Math.exp(Math.max(-60, Math.min(60, event.deltaY)) * 0.004); limits(); }, { passive: false });
    canvas.addEventListener('keydown', (event) => {
      const step = { ArrowLeft: ['turn', -0.12], ArrowRight: ['turn', 0.12], ArrowUp: ['tilt', 0.08], ArrowDown: ['tilt', -0.08] }[event.key];
      if (step) view[step[0]] += step[1];
      else if (event.key === '+' || event.key === '=') view.distance *= 0.88;
      else if (event.key === '-') view.distance *= 1.14;
      else return;
      event.preventDefault();
      limits();
    });
    new ResizeObserver(() => this.draw()).observe(canvas);
  }
}
