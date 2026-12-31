// What Towbot knows how to do, with a drawing of each, the rooms that it knows, and what people taught it for every room. The robot decides what is in the lists
// (services/memory.py and room_maps.py in the towbot repository) and always sends a whole list, so what it no longer knows goes away
// here too. In the database, or in memory.
const crypto = require('crypto');
const { pool } = require('../db');

const SHA = /^[0-9a-f]{64}$/, NAME = /^[a-z0-9][a-z0-9-]{0,60}$/, ROOM = /^[a-z0-9][a-z0-9_-]{0,79}$/, LESSON = /^[0-9a-f]{12}$/;
const LAYERS = ['task', 'skill', 'primitive'], STATUSES = ['proven', 'one_room', 'no_known_room', 'used'], DRAWN = ['run', 'library', 'soon'];
const NOTES = ['landmark', 'floor', 'tight_spot', 'user'];
const MOST = 500, LONGEST = 1 << 20;  // entries, and bytes of a drawing
const ROWS = { items: 1, rooms: 2, everywhere: 3, failures: 4 };  // of testing_memory. Older versions of this website leave a row alone that they don't know
const lists = {};         // {items: {value, updated}, rooms: …}, when there is no database
const films = new Map();  // sha256 -> GIF, the same
const stored = () => Boolean(process.env.DATABASE_URL);
let ready = null;
const tables = () => (ready ||= pool.query(`CREATE TABLE IF NOT EXISTS testing_memory (
  id INTEGER PRIMARY KEY, items JSONB NOT NULL, updated TIMESTAMPTZ DEFAULT NOW());
  CREATE TABLE IF NOT EXISTS testing_films (sha CHAR(64) PRIMARY KEY, gif BYTEA NOT NULL)`)
  .catch((error) => { ready = null; throw error; }));

const number = (value) => (Number.isFinite(value) ? value : null);
// PostgreSQL takes no \0 and no half of a character, so it is cut between whole ones.
const text = (value, most) => (typeof value === 'string' ? Array.from(value.replace(/\0|\p{Surrogate}/gu, '')).slice(0, most).join('') : '');
const some = (value, most) => (Array.isArray(value) ? value.slice(0, most) : []);
const fits = (pattern, value) => typeof value === 'string' && pattern.test(value);
const among = (values, value, other) => (values.includes(value) ? value : other);

/** Only the fields that the page shows, each of the kind it expects. */
function clean(items) {
  return (Array.isArray(items) ? items : []).filter((item) => item && fits(NAME, item.name)).slice(0, MOST).map((item) => {
    const film = fits(SHA, item.film) ? item.film : null;
    return {
      name: item.name, layer: among(LAYERS, item.layer, 'task'), learned: item.learned === true, about: text(item.about, 300),
      status: among(STATUSES, item.status, 'used'), rooms: number(item.rooms), runs: number(item.runs), tries: number(item.tries), last: number(item.last),
      best: { seconds: number(item.best?.seconds), metres: number(item.best?.measured_m), closest: number(item.best?.closest_m) },
      params: some(item.params, 20).filter((param) => text(param?.name, 40)).map((param) => ({
        name: text(param.name, 40), type: text(param.type, 60), default: param.default === null || param.default === undefined ? null : text(param.default, 60) })),
      warning: text(item.warning, 300), film, drawn: film ? among(DRAWN, item.drawn, 'library') : item.drawn === 'soon' ? 'soon' : null, when: number(item.when),
    };
  });
}

/** The same for rooms: names and notes. A note with a `lesson`, its id, is what people taught Towbot there. Where the rooms are is with each map (environments.js). */
function cleanRooms(rooms) {
  return some(rooms, 60).filter((room) => text(room?.name, 80)).map((room) => ({
    id: fits(ROOM, room.id) ? room.id : null, name: text(room.name, 80), aliases: some(room.aliases, 10).map((name) => text(name, 80)).filter(Boolean), seen: number(room.seen),
    notes: some(room.notes, 100).filter((note) => text(note?.text, 300)).map((note) => ({
      kind: among(NOTES, note.kind, 'landmark'), label: text(note.label, 40), text: text(note.text, 300), sure: note.sure === true,
      ...(fits(LESSON, note.lesson) ? { lesson: note.lesson } : {}),
    })),
  }));
}

/** And for what people taught it that holds in every room. */
const cleanEverywhere = (lessons) => some(lessons, 60).filter((one) => fits(LESSON, one?.lesson) && text(one.text, 300)).map((one) => ({ lesson: one.lesson, text: text(one.text, 300) }));

/** What went wrong, why, and what Towbot does differently now. */
const cleanFailures = (notes) => some(notes, 60).filter((one) => fits(LESSON, one?.lesson) && text(one.cause, 300) && text(one.change, 300)).map((one) => ({
  lesson: one.lesson, activity: text(one.activity, 80), room: text(one.room, 80), cause: text(one.cause, 300), change: text(one.change, 300), times: number(one.times), solved: one.solved === true,
}));

let queue = Promise.resolve();
/** One after the other, so that an older list never comes after a newer one. */
function inOrder(work) {
  const done = queue.then(work);
  queue = done.catch(() => {});
  return done;
}

async function put(what, value) {
  if (!stored()) return void (lists[what] = { value, updated: new Date() });
  await tables();
  await pool.query(`INSERT INTO testing_memory (id, items) VALUES ($1, $2)
    ON CONFLICT (id) DO UPDATE SET items = $2, updated = NOW()`, [ROWS[what], JSON.stringify(value)]);
}

/** Replaces the list. Returns the drawings that are still missing. */
const save = (value) => inOrder(async () => {
  const items = clean(value), wanted = [...new Set(items.map((item) => item.film).filter(Boolean))];
  await put('items', items);
  if (!stored()) {
    for (const sha of films.keys()) if (!wanted.includes(sha)) films.delete(sha);
    return wanted.filter((sha) => !films.has(sha));
  }
  await pool.query('DELETE FROM testing_films WHERE NOT (sha = ANY($1))', [wanted]);
  const { rows: there } = await pool.query('SELECT sha FROM testing_films');
  return wanted.filter((sha) => !there.some((row) => row.sha === sha));
});

const saveRooms = (value) => inOrder(() => put('rooms', cleanRooms(value)));
const saveEverywhere = (value) => inOrder(() => put('everywhere', cleanEverywhere(value)));
const saveFailures = (value) => inOrder(() => put('failures', cleanFailures(value)));

/** The robot has just forgotten this lesson. The lists that it sends next say so too, but that may take minutes. */
const forget = (lesson) => inOrder(async () => {
  const { rooms, everywhere, failures } = await read(), isIt = (one) => one.lesson === lesson;
  if (everywhere.some(isIt)) await put('everywhere', everywhere.filter((one) => !isIt(one)));
  if (failures.some(isIt)) await put('failures', failures.filter((one) => !isIt(one)));
  if (rooms.some((room) => room.notes.some(isIt))) await put('rooms', rooms.map((room) => ({ ...room, notes: room.notes.filter((note) => !isIt(note)) })));
});

/** {items, rooms, everywhere, failures, updated}: when the robot last sent one of them. */
async function read() {
  const found = {};
  if (stored()) {
    await tables();
    for (const row of (await pool.query('SELECT id, items, updated FROM testing_memory')).rows) {
      const what = Object.keys(ROWS).find((key) => ROWS[key] === row.id);
      if (what) found[what] = { value: row.items, updated: row.updated };
    }
  } else Object.assign(found, lists);
  const times = Object.values(found).map((one) => new Date(one.updated));
  return { items: found.items?.value || [], rooms: found.rooms?.value || [], everywhere: found.everywhere?.value || [], failures: found.failures?.value || [], updated: times.length ? new Date(Math.max(...times)) : null };
}

/** Keeps a drawing, if it is a GIF, what its name says, and in the list. */
const saveFilm = (sha, base64) => inOrder(async () => {
  if (!fits(SHA, sha) || typeof base64 !== 'string' || base64.length > LONGEST * 1.4) return;
  const gif = Buffer.from(base64, 'base64');
  if (gif.length > LONGEST || !/^GIF8[79]a/.test(gif.toString('latin1', 0, 6)) || crypto.createHash('sha256').update(gif).digest('hex') !== sha) return;
  if (!(await read()).items.some((item) => item.film === sha)) return;
  if (!stored()) return void films.set(sha, gif);
  await pool.query('INSERT INTO testing_films (sha, gif) VALUES ($1, $2) ON CONFLICT (sha) DO NOTHING', [sha, gif]);
});

async function film(sha) {
  if (!fits(SHA, sha)) return null;
  if (!stored()) return films.get(sha) ?? null;
  await tables();
  return (await pool.query('SELECT gif FROM testing_films WHERE sha = $1', [sha])).rows[0]?.gif ?? null;
}

module.exports = { ROOM, LESSON, clean, cleanRooms, save, saveRooms, saveEverywhere, saveFailures, forget, read, saveFilm, film };
