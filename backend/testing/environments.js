// The SLAM maps that Towbot has made, one for each time its mapping began, so that they can be seen while it is off and compared.
// The robot sends them (services/environments.py in the towbot repository). One that it no longer has stays here, up to MOST.
// In the database, or in memory.
const { pool } = require('../db');

const ID = /^\d{8}T\d{6}Z-[0-9a-f]{8}$/, STATE = /^[0-9a-f]{16}$/;
const MOST = 60, MAP = 1 << 20, SCAN = 2 << 20;  // environments, and bytes of each
const kept = new Map();  // id -> {about, map, scan}, when there is no database
const stored = () => Boolean(process.env.DATABASE_URL);
let ready = null;
const table = () => (ready ||= pool.query(`CREATE TABLE IF NOT EXISTS testing_environments (
  id VARCHAR(40) PRIMARY KEY, about JSONB NOT NULL, map BYTEA NOT NULL, scan BYTEA)`)
  .catch((error) => { ready = null; throw error; }));

const numbers = (value, count, most) => (Array.isArray(value) && value.length === count && value.every((v) => Number.isFinite(v) && Math.abs(v) <= most) ? value : null);
const known = (id) => typeof id === 'string' && ID.test(id);

/** Only what the page shows, or null if it can't be shown. */
function clean(about) {
  const size = numbers(about?.size, 2, 8000), origin = numbers(about?.origin, 2, 1000), { id, n, began, saved, cell, area } = about || {};
  if (!known(id) || !STATE.test(String(n)) || ![began, saved, cell, area].every(Number.isFinite) || !size?.every((v) => Number.isInteger(v) && v > 0) || !origin || cell <= 0) return null;
  return { id, n: String(n), began, saved, cell, size, origin, at: numbers(about.at, 3, 1000), area };
}

const bytes = (base64, most) => (typeof base64 === 'string' && base64.length <= most * 1.4 ? Buffer.from(base64, 'base64') : null);

/** From {id: n} those ids that aren't here in that state. */
async function missing(have) {
  const offered = Object.entries(have && typeof have === 'object' ? have : {}).filter(([id, n]) => known(id) && STATE.test(String(n)));
  const here = new Map((await list()).map((one) => [one.id, one.n]));
  return offered.sort().reverse().slice(0, MOST).filter(([id, n]) => here.get(id) !== n).map(([id]) => id);
}

async function save(sent, mapText, scanText) {
  const about = clean(sent), map = bytes(mapText, MAP);
  if (!about || !map || map.length > MAP || map.toString('latin1', 0, 8) !== '\x89PNG\r\n\x1a\n') return;
  let scan = bytes(scanText, SCAN);
  if (scan && (scan.length < 8 || scan.length !== 8 + 9 * scan.readUInt32LE(0))) scan = null;
  about.points = scan ? scan.readUInt32LE(0) : 0;
  if (!stored()) {
    kept.set(about.id, { about, map, scan });
    for (const id of [...kept.keys()].sort().reverse().slice(MOST)) kept.delete(id);
    return;
  }
  await table();
  await pool.query(`INSERT INTO testing_environments (id, about, map, scan) VALUES ($1, $2, $3, $4)
    ON CONFLICT (id) DO UPDATE SET about = $2, map = $3, scan = $4`, [about.id, JSON.stringify(about), map, scan]);
  await pool.query('DELETE FROM testing_environments WHERE id NOT IN (SELECT id FROM testing_environments ORDER BY id DESC LIMIT $1)', [MOST]);
}

/** The newest first. The ids begin with the time. */
async function list() {
  if (!stored()) return [...kept.keys()].sort().reverse().map((id) => kept.get(id).about);
  await table();
  return (await pool.query('SELECT about FROM testing_environments ORDER BY id DESC')).rows.map((row) => row.about);
}

/** what: 'map' (a PNG) or 'scan' (see cloud() in frontend/src/space.js) */
async function file(id, what) {
  if (!known(id) || !['map', 'scan'].includes(what)) return null;
  if (!stored()) return kept.get(id)?.[what] ?? null;
  await table();
  return (await pool.query(`SELECT ${what} AS file FROM testing_environments WHERE id = $1`, [id])).rows[0]?.file ?? null;
}

module.exports = { clean, missing, save, list, file };
