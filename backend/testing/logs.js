// Copies of the robot's reports, so they can be read while it is off. In the database, or in memory when there is none.
const crypto = require('crypto');
const { pool } = require('../db');

const NAME = /^\d{4}-\d\d-\d\d \d{4} [^/\\]{1,250} \(\w{6,40}\)\.md$/;
const LONGEST = 1 << 20;
const memory = new Map();
const stored = () => Boolean(process.env.DATABASE_URL);
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
let ready = null;
const table = () => (ready ||= pool.query(`CREATE TABLE IF NOT EXISTS testing_logs (
  name VARCHAR(400) PRIMARY KEY, body TEXT NOT NULL, hash CHAR(64) NOT NULL, updated TIMESTAMPTZ DEFAULT NOW())`)
  .catch((error) => { ready = null; throw error; }));

/** Which of {name: hash} are new or have changed. */
async function missing(have) {
  const names = Object.keys(have).filter((name) => NAME.test(name));
  let known = memory;
  if (stored()) {
    await table();
    const { rows } = await pool.query('SELECT name, hash FROM testing_logs WHERE name = ANY($1)', [names]);
    known = new Map(rows.map((row) => [row.name, row]));
  }
  return names.filter((name) => known.get(name)?.hash !== have[name]);
}

async function save(name, body) {
  if (!NAME.test(name) || typeof body !== 'string' || body.length > LONGEST) return;
  if (!stored()) return void memory.set(name, { name, body, hash: hash(body), updated: new Date() });
  await table();
  await pool.query(`INSERT INTO testing_logs (name, body, hash) VALUES ($1, $2, $3)
    ON CONFLICT (name) DO UPDATE SET body = $2, hash = $3, updated = NOW()`, [name, body, hash(body)]);
}

async function list() {
  if (!stored()) return [...memory.values()].map(({ name, updated }) => ({ name, updated })).sort((a, b) => (a.name < b.name ? 1 : -1));
  await table();
  return (await pool.query('SELECT name, updated FROM testing_logs ORDER BY name DESC')).rows;
}

async function one(name) {
  if (!stored()) return memory.get(name)?.body ?? null;
  await table();
  return (await pool.query('SELECT body FROM testing_logs WHERE name = $1', [name])).rows[0]?.body ?? null;
}

module.exports = { missing, save, list, one };
