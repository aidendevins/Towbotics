// The SLAM maps that Towbot has made, one for each time its mapping began, so that they can be seen while it is off and compared.
// The robot sends them (services/environments.py in the towbot repository). One that it no longer has stays here, up to MOST.
// What people add on the page is kept beside it, so a newer state of the map doesn't undo it: a name, and changes to the objects.
// Of a place with more than one map the robot also sends one that all of them are layered onto (services/whole_map.py): it has `maps`, where the zero
// of each run is on it.
// In the database, or in memory.
const crypto = require('crypto');
const zlib = require('zlib');
const { promisify } = require('util');
const { pool } = require('../db');
const { ROOM } = require('./memory');

const ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/, STATE = /^[0-9a-f]{16}$/;
const MOST = 60, MAP = 1 << 20, SCAN = 2 << 20, FULL = 24 << 20, OPENED = 120 << 20;  // environments, and bytes of each. OPENED: of a full scan, unpacked
const PAGES = 8;  // of photos on a full scan
const NAME = 60, LABEL = 40, THINGS = 200, ROOMS = 60, SPOTS = 60;  // characters; objects and rooms of one environment, and spots of a room
const kept = new Map();  // id -> {about, map, scan, full, full_n, number, edits}, when there is no database
const stored = () => Boolean(process.env.DATABASE_URL);
let ready = null;
const table = () => (ready ||= (async () => {
  await pool.query(`CREATE TABLE IF NOT EXISTS testing_environments (
    id VARCHAR(40) PRIMARY KEY, about JSONB NOT NULL, map BYTEA NOT NULL, scan BYTEA)`);
  await pool.query('ALTER TABLE testing_environments ADD COLUMN IF NOT EXISTS number INTEGER, ADD COLUMN IF NOT EXISTS edits JSONB, ADD COLUMN IF NOT EXISTS "full" BYTEA, ADD COLUMN IF NOT EXISTS full_n VARCHAR(8)');
  await pool.query(`UPDATE testing_environments AS e SET number = s.place
    FROM (SELECT id, ROW_NUMBER() OVER (ORDER BY id) AS place FROM testing_environments) AS s WHERE e.id = s.id AND e.number IS NULL`);
})().catch((error) => { ready = null; throw error; }));

const numbers = (value, count, most) => (Array.isArray(value) && value.length === count && value.every((v) => Number.isFinite(v) && Math.abs(v) <= most) ? value : null);
const known = (id) => typeof id === 'string' && ID.test(id);

const words = (value, most) => (typeof value === 'string' ? [...value.replace(/[\s\p{C}]+/gu, ' ').trim()].slice(0, most).join('') : '');
/** An object {label, at: [x, y, turn], size: [length, width]} in metres on the map, or null. */
function thing(value) {
  const label = words(value?.label, LABEL), at = numbers(value?.at, 3, 1000), size = numbers(value?.size, 2, 10);
  return label && at && size?.every((v) => v > 0) ? { label, at, size } : null;
}
/** Those that the robot recognised. */
const things = (value) => (Array.isArray(value) ? value.slice(0, THINGS) : []).filter((one) => /^[nu][0-9a-f]{12}$/.test(String(one?.id)) && thing(one)).map((one) => ({ id: one.id, ...thing(one) }));

/** Where the rooms are on the map that the robot knows: [{id, name, spots: [[x, y]]}]. Null if it hasn't looked for them. */
const rooms = (value) => (Array.isArray(value) ? value.slice(0, ROOMS).filter((one) => typeof one?.id === 'string' && ROOM.test(one.id) && words(one.name, 80)).map((one) => ({
  id: one.id, name: words(one.name, 80), spots: (Array.isArray(one.spots) ? one.spots : []).slice(0, SPOTS).map((spot) => numbers(spot, 2, 1000)).filter(Boolean),
})).filter((one) => one.spots.length) : null);

const count = (v) => Number.isSafeInteger(v) && v >= 0;
/** {name of a model: {calls, input, output, write, read}} */
function tokens(value) {
  const parts = ['calls', 'input', 'output', 'write', 'read'], models = Object.entries(value && typeof value === 'object' ? value : {}).slice(0, 20);
  return Object.fromEntries(models.filter(([name, one]) => /^[a-z0-9][\w.:-]{0,59}$/.test(name) && parts.every((p) => count(one?.[p]))).map(([name, one]) => [name, Object.fromEntries(parts.map((p) => [p, one[p]]))]));
}
const seconds = (v) => (count(v) ? v : null);
/** A chat {id, title, began, ended, working, driving (seconds or null), plan (whether it ran on a Claude plan), models: tokens}, or null. */
function run(value) {
  if (!/^[\w-]{1,80}$/.test(String(value?.id)) || !count(value.began) || !count(value.ended) || value.ended < value.began) return null;
  return { id: value.id, title: words(value.title, 80), began: value.began, ended: value.ended, working: seconds(value.working), driving: seconds(value.driving), plan: value.plan === true, models: tokens(value.models) };
}
/** The chats while this map was made: {chats, models: tokens, runs}, or null. */
function usage(value) {
  if (!count(value?.chats)) return null;
  return { chats: value.chats, models: tokens(value.models), runs: (Array.isArray(value.runs) ? value.runs : []).slice(0, 40).map(run).filter(Boolean) };
}

/** About the full 3D scan that somebody asked for: {n: changes with its file, points, at, shots, spots, cell}, or null. */
function fullScan(value) {
  if (!/^[0-9a-f]{8}$/.test(String(value?.n)) || !['points', 'at', 'shots', 'spots'].every((key) => count(value[key])) || !(value.cell > 0 && value.cell < 1)) return null;
  return Object.fromEntries(['n', 'points', 'at', 'shots', 'spots', 'cell'].map((key) => [key, value[key]]));
}

/** On a whole map: {id of a run: [x, y, turn]}. Null on that of one run. */
function runsOn(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).slice(0, MOST).filter(([id, at]) => known(id) && numbers(at, 3, 1000)).map(([id, at]) => [id, numbers(at, 3, 1000)]));
}

/** Only what the page shows, or null if it can't be shown. */
function clean(about) {
  const size = numbers(about?.size, 2, 8000), origin = numbers(about?.origin, 2, 1000), { id, n, began, saved, cell, area } = about || {};
  if (!known(id) || !STATE.test(String(n)) || ![began, saved, cell, area].every(Number.isFinite) || !size?.every((v) => Number.isInteger(v) && v > 0) || !origin || cell <= 0) return null;
  return { id, n: String(n), began, saved, cell, size, origin, at: numbers(about.at, 3, 1000), area, things: things(about.things), rooms: rooms(about.rooms), usage: usage(about.usage), full: fullScan(about.full), ...(known(about.place) && (about.place < id || about.maps) && { place: about.place }), ...(runsOn(about.maps) && known(about.place) && { maps: runsOn(about.maps), more: count(about.more) ? about.more : 0 }) };
}

const bytes = (base64, most) => (typeof base64 === 'string' && base64.length <= most * 1.4 ? Buffer.from(base64, 'base64') : null);

/** From {id: n} those ids that aren't here in that state. */
async function missing(have) {
  const offered = Object.entries(have && typeof have === 'object' ? have : {}).filter(([id, n]) => known(id) && STATE.test(String(n)));
  const here = new Map((await list()).map((one) => [one.id, 'full' in one && !one.coming ? one.n : null]));  // stored before this website knew full scans, or its scan never came: ask again
  return offered.sort().reverse().slice(0, MOST).filter(([id, n]) => here.get(id) !== n).map(([id]) => id).reverse();  // the oldest first: they are numbered as they come
}

/** Returns the id if the full 3D scan of this map still has to be sent, else null. */
async function save(sent, mapText, scanText) {
  const about = clean(sent), map = bytes(mapText, MAP);
  if (!about || !map || map.length > MAP || map.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') return null;
  let scan = bytes(scanText, SCAN);
  if (scan && (scan.length < 8 || scan.length !== 8 + 9 * scan.readUInt32LE(0))) scan = null;
  about.points = scan ? scan.readUInt32LE(0) : 0;
  /** The full scan whose file is here stays on offer until the file of a newer one has come. */
  const before = (old) => { const had = [old?.about.full, old?.about.had].find((each) => each && each.n === old.full_n); if (had && about.full && had.n !== about.full.n) about.had = had; };
  if (!stored()) {
    const old = kept.get(about.id);
    before(old);
    kept.set(about.id, { ...old, about, map, scan, number: old?.number ?? Math.max(0, ...[...kept.values()].map((e) => e.number)) + 1, edits: old?.edits ?? null });
    for (const id of [...kept.keys()].filter((each) => !kept.get(each).about.maps).sort().reverse().slice(MOST)) kept.delete(id);
    return about.full && about.full.n !== old?.full_n ? about.id : null;
  }
  await table();
  before((await pool.query('SELECT about, full_n FROM testing_environments WHERE id = $1', [about.id])).rows[0]);
  await pool.query(`INSERT INTO testing_environments (id, about, map, scan, number)
    VALUES ($1, $2, $3, $4, (SELECT COALESCE(MAX(number), 0) + 1 FROM testing_environments))
    ON CONFLICT (id) DO UPDATE SET about = $2, map = $3, scan = $4`, [about.id, JSON.stringify(about), map, scan]);
  await pool.query("DELETE FROM testing_environments WHERE about->'maps' IS NULL AND id NOT IN (SELECT id FROM testing_environments WHERE about->'maps' IS NULL ORDER BY id DESC LIMIT $1)", [MOST]);
  const here = (await pool.query('SELECT full_n FROM testing_environments WHERE id = $1', [about.id])).rows[0];
  return here && about.full && about.full.n !== here.full_n ? about.id : null;
}

/** Whether a full 3D scan is complete, with photos on it ('TBS2') or without. See pack() in services/full_scan.py of the towbot repository. */
async function whole(file) {
  const photos = file.length > 12 && file.toString('latin1', 0, 4) === 'TBS2', many = photos ? file.readUInt32LE(8) : 0;
  let shape = file;
  if (photos) {
    const begin = 12 + 4 * many, end = begin + file.readUInt32LE(4);
    if (many > PAGES || end > file.length) return false;
    let at = end;
    for (let k = 0; k < many; k++) {
      if (at + 2 > file.length || file.readUInt16BE(at) !== 0xffd8) return false;  // JPEG
      at += file.readUInt32LE(12 + 4 * k);
    }
    if (at !== file.length) return false;
    shape = file.subarray(begin, end);
  }
  const open = await promisify(zlib.inflate)(shape, { maxOutputLength: OPENED }).catch(() => null);
  if (!open || open.length < 16 || open.toString('latin1', 0, 4) !== (photos ? 'TBG2' : 'TBS1')) return false;
  const corners = open.readUInt32LE(4);
  return open.length === 16 + 9 * corners + 16 * open.readUInt32LE(8) + (photos ? 4 * (many + 1) + 4 * corners : 0);
}

let coming = null;
/** A full scan comes in pieces, one after the other. Returns the file with the last of them, else null. */
function piece({ full, n, part, of, file }) {
  const data = Number.isInteger(part) && Number.isInteger(of) && part >= 0 && part < of && bytes(file, FULL);
  if (part === 0) coming = { full, n, of, parts: [], size: 0 };
  if (!data || !coming || coming.full !== full || coming.n !== n || coming.of !== of || coming.parts.length !== part || (coming.size += data.length) > FULL) { coming = null; return null; }
  coming.parts.push(data);
  if (part + 1 < of) return null;
  const all = Buffer.concat(coming.parts);
  coming = null;
  return all;
}

/** The full 3D scan of a map: a file that the page unpacks, see surface() in frontend/src/space.js. It comes by itself, because it is big. */
async function saveFull(id, n, text) {
  const file = known(id) && /^[0-9a-f]{8}$/.test(String(n)) && (Buffer.isBuffer(text) ? text : bytes(text, FULL));
  if (!file || file.length > FULL || !(await whole(file))) return;
  if (!stored()) { if (kept.has(id)) Object.assign(kept.get(id), { full: file, full_n: n }); return; }
  await table();
  await pool.query('UPDATE testing_environments SET "full" = $2, full_n = $3 WHERE id = $1', [id, file, n]);
}

/** A full scan is offered once its file is here. Until then, `coming`, with the one from before if there is one. */
const shown = ({ about: { had, ...about }, number, edits, full_n: here }) => ({ things: [], ...about, ...('full' in about && { full: [about.full, had].find((each) => each && each.n === here) ?? null, coming: Boolean(about.full && about.full.n !== here) }), number, name: edits?.name || '', edits: edits?.things || {}, ...(edits?.out && { out: true }) });

/** The newest first. The ids begin with the time. `edits` are the changes to `things`: {id: {label, at, size, gone}}. */
async function list() {
  if (!stored()) return together([...kept.keys()].sort().reverse().map((id) => shown(kept.get(id))));
  await table();
  return together((await pool.query('SELECT about, number, edits, full_n FROM testing_environments ORDER BY id DESC')).rows.map(shown));
}

/** What people changed on the single runs, where it is on the whole map. The newest run counts. */
function inherited(whole, by) {
  const found = {};
  for (const [id, [x, y, turn]] of Object.entries(whole.maps).sort()) {
    for (const [key, one] of Object.entries(by.get(id)?.edits || {})) {
      const [ax, ay, angle] = one.at, [cos, sin] = [Math.cos(turn), Math.sin(turn)];
      found[key] = { ...one, at: [x + cos * ax - sin * ay, y + sin * ax + cos * ay, angle + turn] };
    }
  }
  return found;
}

/** Maps of one place get the same `place`, number and name. The robot recognises a place by its walls, and people by giving two maps the same name. */
function together(all) {
  const by = new Map(all.map((one) => [one.id, one]));
  // Two places may have turned out to be one: the whole map of the one that is gone is out of date
  const maps = all.filter((one) => !one.maps || Object.keys(one.maps).every((id) => !by.has(id) || (by.get(id).place || id) === one.place)).map((one) => (one.maps ? { ...one, edits: { ...inherited(one, by), ...one.edits } } : one));
  const places = new Map(), names = new Map();
  for (const one of [...maps].reverse()) {  // the oldest first
    const place = one.place || one.id;
    places.set(place, [...(places.get(place) || []), one]);
  }
  for (const [place, some] of [...places]) {
    const name = some.find((one) => one.name)?.name, first = name && names.get(name);
    if (first) { places.get(first).push(...some); places.delete(place); } else if (name) names.set(name, place);
  }
  const found = new Map();
  for (const [place, some] of places) {
    const name = some.find((one) => one.name)?.name || '', number = Math.min(...some.map((one) => one.number));
    for (const one of some) found.set(one.id, { ...one, place, name, number });
  }
  return maps.map((one) => found.get(one.id));
}

let turn = Promise.resolve();
/** Changes what people added, one after the other. change(edits) throws if it can't be done. Returns the environment, or null if it isn't there. */
function edit(id, change) {
  const next = turn.then(async () => {
    if (!known(id)) return null;
    if (stored()) await table();
    const one = stored() ? (await pool.query('SELECT about, number, edits, full_n FROM testing_environments WHERE id = $1', [id])).rows[0] : kept.get(id);
    if (!one) return null;
    const edits = { name: one.edits?.name || '', things: { ...one.edits?.things }, ...(one.edits?.out && { out: true }) };
    change(edits);
    if (stored()) await pool.query('UPDATE testing_environments SET edits = $2 WHERE id = $1', [id, JSON.stringify(edits)]);
    else one.edits = edits;
    return shown({ ...one, edits });
  });
  turn = next.catch(() => {});
  return next;
}
const wrong = (text) => Object.assign(new Error(text), { status: 400 });
/** Gives the place on this map a name, on all its maps. */
async function rename(id, name) {
  const all = await list(), one = all.find((e) => e.id === id);
  let done = null;
  for (const { id: each } of all.filter((e) => one && e.place === one.place)) done = await edit(each, (edits) => { edits.name = words(name, NAME); });
  return done;
}

/** {id (none for a new one), label, at, size}; with gone: true it isn't an object, or not any more; {restore: true} brings those back. */
async function change(id, body) {
  const maps = await list(), whole = maps.find((one) => one.id === id && one.maps), from = whole ? inherited(whole, new Map(maps.map((one) => [one.id, one]))) : {};
  if (whole && body?.restore === true) for (const run of Object.keys(whole.maps)) await changeOn(run, body);
  return changeOn(id, body, from);
}
/** from: the changes on the runs of a whole map */
const changeOn = (id, body, from = {}) => edit(id, ({ things: all }) => {
  if (body?.restore === true) return void Object.keys(all).forEach((key) => { if (all[key].gone) delete all[key]; });
  const ident = body?.id ?? `w${crypto.randomBytes(6).toString('hex')}`, gone = body?.gone === true;
  if (!/^[nuw][0-9a-f]{12}$/.test(String(ident)) || (body?.id && ident[0] === 'w' && !Object.hasOwn(all, ident) && !Object.hasOwn(from, ident))) throw wrong('This object is not there any more.');
  if (gone && body.id && ident[0] === 'w' && !Object.hasOwn(from, ident)) return void delete all[ident];
  const value = thing(gone ? { ...body, label: body.label || 'nothing' } : body);
  if (!value) throw wrong('An object needs a name, a place and a size.');
  if (!Object.hasOwn(all, ident) && Object.keys(all).length >= THINGS) throw wrong(`At most ${THINGS} changes on one map.`);
  all[ident] = gone ? { ...value, gone } : value;
});

/** Leaves a run out of the whole map of its place, or puts it back. The robot does it, see leftOut(). */
const leave = (id, body) => edit(id, (edits) => { if (body?.out === true) edits.out = true; else delete edits.out; });
const leftOut = async () => (await list()).filter((one) => one.out && !one.maps).map((one) => one.id);

/** what: 'map' (a PNG), 'scan' (see cloud() in frontend/src/space.js) or 'full' (see surface() there) */
async function file(id, what) {
  if (!known(id) || !['map', 'scan', 'full'].includes(what)) return null;
  if (!stored()) return kept.get(id)?.[what] ?? null;
  await table();
  return (await pool.query(`SELECT "${what}" AS file FROM testing_environments WHERE id = $1`, [id])).rows[0]?.file ?? null;
}

module.exports = { known, clean, run, missing, save, saveFull, piece, list, file, rename, change, leave, leftOut, kept };
