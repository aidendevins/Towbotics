// Copies of the robot's reports, so they can be read while it is off. In the database, or in memory when there is none.
const crypto = require('crypto');
const { pool } = require('../db');
const { run } = require('./environments');

const NAME = /^\d{4}-\d\d-\d\d \d{4} [^/\\]{1,250} \(\w{6,40}\)\.md$/;
const LONGEST = 1 << 20;
const memory = new Map();
const stored = () => Boolean(process.env.DATABASE_URL);
const hash = (text) => crypto.createHash('sha256').update(text).digest('hex');
let ready = null;
const table = () => (ready ||= pool.query(`CREATE TABLE IF NOT EXISTS testing_logs (
  name VARCHAR(400) PRIMARY KEY, body TEXT NOT NULL, hash CHAR(64) NOT NULL, updated TIMESTAMPTZ DEFAULT NOW())`)
  .catch((error) => { ready = null; throw error; }));

const runs = new Map();  // name -> how long the chat ran and what Claude used in it, when there is no database
let runsReady = null;
const runsTable = () => (runsReady ||= pool.query('CREATE TABLE IF NOT EXISTS testing_runs (name VARCHAR(400) PRIMARY KEY, run JSONB NOT NULL)')
  .catch((error) => { runsReady = null; throw error; }));

/** From {name of a log: its chat}. One that the robot no longer has stays. */
async function saveRuns(sent) {
  const good = Object.entries(sent && typeof sent === 'object' ? sent : {}).filter(([name]) => NAME.test(name)).map(([name, value]) => [name, run(value)]).filter(([, value]) => value);
  if (!stored()) return void good.forEach(([name, value]) => runs.set(name, value));
  if (!good.length) return;
  await runsTable();
  await pool.query(`INSERT INTO testing_runs (name, run) SELECT key, value FROM jsonb_each($1::jsonb)
    ON CONFLICT (name) DO UPDATE SET run = EXCLUDED.run`, [JSON.stringify(Object.fromEntries(good))]);
}

async function allRuns() {
  if (!stored()) return runs;
  await runsTable();
  return new Map((await pool.query('SELECT name, run FROM testing_runs')).rows.map((row) => [row.name, row.run]));
}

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

/** The figures of a report, from the lines that services/reports.py writes. Quotes of people start with > and don't count. */
function figures(body) {
  const lines = body.split('\n'), about = lines.find((line) => !/^[#>]/.test(line) && / asks?\b/.test(line) && line.includes(' · ')) || '';
  const number = (pattern) => Number(about.match(pattern)?.[1] ?? 0);
  let stops = 0;
  for (const line of lines) {
    const found = line.match(/^- Stopped or refused(?: (\d+) times)?:/);
    if (found) stops += Number(found[1] ?? 1);
  }
  return { asks: number(/(\d+) asks?\b/), moves: number(/(\d+) moves/), metres: number(/([\d.]+) m driven/), stops };
}

const known = new Map();  // name -> {hash, figures}, so that a report is only read when it has changed
async function list() {
  let rows = [...memory.values()].sort((a, b) => (a.name < b.name ? 1 : -1));
  if (stored()) {
    await table();
    rows = (await pool.query('SELECT name, hash, updated FROM testing_logs ORDER BY name DESC')).rows;
    const fresh = rows.filter((row) => known.get(row.name)?.hash !== row.hash).map((row) => row.name);
    if (fresh.length) {
      const { rows: bodies } = await pool.query('SELECT name, hash, body FROM testing_logs WHERE name = ANY($1)', [fresh]);
      for (const row of bodies) known.set(row.name, { hash: row.hash, figures: figures(row.body) });
    }
  }
  const ran = await allRuns();
  return rows.map(({ name, updated, body }) => ({ name, updated, ...(body === undefined ? known.get(name)?.figures : figures(body)), ...(ran.has(name) && { run: ran.get(name) }) }));
}

async function one(name) {
  if (!stored()) return memory.get(name)?.body ?? null;
  await table();
  return (await pool.query('SELECT body FROM testing_logs WHERE name = $1', [name])).rows[0]?.body ?? null;
}

module.exports = { figures, missing, save, saveRuns, list, one };
