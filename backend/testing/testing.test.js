// npm test. A pretend robot connects to the real server. Addresses are set the way Railway's edge sets them.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert');
const { once } = require('node:events');
const crypto = require('node:crypto');
const WebSocket = require('ws');

const KEY = 'k'.repeat(40), HOME = '203.0.113.7', AWAY = '198.51.100.9', SITE = 'http://localhost:5173';
Object.assign(process.env, { PORT: '0', RAILWAY_ENVIRONMENT: 'test', ADMIN_PASSWORD: 'look but not touch', CONTROL_PASSWORD: 'now you may drive', ROBOT_KEY: KEY });
delete process.env.DATABASE_URL;
const access = require('./access');
const { server } = require('../server');
let base, robot, heard, page;

const call = async (path, { ip = AWAY, body, token = page, control, method } = {}) => {
  const reply = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), body: body && JSON.stringify(body), headers: {
    'x-real-ip': ip, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(control && { 'x-control': control }) } });
  const text = await reply.text();
  let value; try { value = JSON.parse(text); } catch { value = text; }
  return { status: reply.status, value, headers: reply.headers };
};
const until = async (check) => { for (let i = 0; i < 200; i += 1) { const v = check(); if (v) return v; await new Promise((r) => setTimeout(r, 10)); } throw new Error('never happened'); };
const plug = async (key = KEY) => {
  const socket = new WebSocket(base.replace('http', 'ws') + '/robot-link', { headers: { authorization: `Bearer ${key}`, 'x-real-ip': HOME } });
  heard = [];
  socket.on('message', (data) => {
    const message = JSON.parse(data);
    heard.push(message);
    if (message.path) {
      const id = Buffer.alloc(4); id.writeUInt32BE(message.id);
      socket.send(JSON.stringify({ id: message.id, status: 200, type: 'application/json' }));
      socket.send(Buffer.concat([id, Buffer.from(JSON.stringify({ path: message.path, body: message.body }))]));
      socket.send(JSON.stringify({ id: message.id, end: true }));
    }
    if (message.manual === 'begin') socket.send(JSON.stringify({ manual: 'on' }));
  });
  await once(socket, 'open');
  return socket;
};
const wheel = async (options = {}) => {
  const socket = new WebSocket(base.replace('http', 'ws') + '/drive', { headers: { origin: options.origin || SITE, 'x-real-ip': options.ip || AWAY } }), got = [];
  socket.on('message', (data) => got.push(JSON.parse(data)));
  await once(socket, 'open');
  socket.send(JSON.stringify({ page: 'page' in options ? options.page : page, control: options.control }));
  return { socket, got };
};
const frame = async (options) => (await call('/api/testing/frame', { body: {}, ...options })).value.path;

before(async () => {
  if (!server.listening) await once(server, 'listening');
  base = `http://127.0.0.1:${server.address().port}`;
  page = (await call('/api/login', { token: null, body: { password: process.env.ADMIN_PASSWORD } })).value.token;
});
beforeEach(async () => { access.forget(); robot?.terminate(); robot = await plug(); });
after(() => { robot.terminate(); server.close(); server.closeAllConnections(); });

test('without the password nothing is shown', async () => {
  for (const token of [null, '0612', 'a.b', `${page}x`, page.replace(/^./, 'x')]) {
    for (const path of ['/api/admin/contacts', '/api/admin/analytics', '/api/testing/state', '/api/testing/logs', '/api/testing/environments', '/api/testing/environments/20261230T041756Z-f1de1d53/map', '/api/testing/memory', `/api/testing/memory/${'a'.repeat(64)}`]) assert.equal((await call(path, { token })).status, 401, path);
  }
  assert.equal((await call(`/robot/${page}/api/chats`)).status, 401);  // another kind of permission
});
test('a few wrong passwords lock that address out, and not the others', async () => {
  for (let i = 0; i < 5; i += 1) assert.equal((await call('/api/login', { token: null, body: { password: '0612' } })).status, 401);
  const right = { token: null, body: { password: process.env.ADMIN_PASSWORD } };
  assert.equal((await call('/api/login', right)).status, 429);
  assert.equal((await call('/api/login', { ...right, ip: HOME })).status, 200);
});
test('a password that is short, missing or used twice lets nobody in', async () => {
  const { ADMIN_PASSWORD, CONTROL_PASSWORD } = process.env;
  try {
    for (const short of ['061']) {
      process.env.ADMIN_PASSWORD = short;
      assert.equal((await call('/api/login', { token: null, body: { password: short } })).status, 503);
    }
    process.env.ADMIN_PASSWORD = '0612';  // short is enough to look, not to control
    assert.equal((await call('/api/login', { token: null, body: { password: '0612' } })).status, 200);
    process.env.CONTROL_PASSWORD = '4711';
    const short = access.sign({ kind: 'page' }, 5);
    assert.equal((await call('/api/testing/unlock', { token: short, body: { password: '4711' } })).status, 503);
    assert.equal((await call('/api/testing/state', { token: short })).value.unlockable, false);
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.CONTROL_PASSWORD = ADMIN_PASSWORD;
    const token = access.sign({ kind: 'page' }, 5);
    assert.equal((await call('/api/testing/unlock', { token, body: { password: ADMIN_PASSWORD } })).status, 503);
  } finally { Object.assign(process.env, { ADMIN_PASSWORD, CONTROL_PASSWORD }); }
});
test('away from home everything can be seen and only STOP can be pressed', async () => {
  const at = await frame();
  assert.equal((await call(`${at}api/chats`)).value.path, '/api/chats');
  assert.equal((await call(`${at}api/chats/x/events?after=3`)).value.path, '/api/chats/x/events?after=3');
  for (const path of ['api/chats', 'api/chats/x/arm', 'api/chats/x/message', 'api/rooms/x/delete']) assert.equal((await call(at + path, { body: { a: 1 } })).status, 403, path);
  assert.equal((await call(`${at}api/disarm-all`, { body: {} })).status, 200);
  assert.equal((await call(`${at}api/chats`, { method: 'DELETE' })).status, 405);
  const say = async (text) => (await call(`${at}api/chats/x/message`, { body: { text } })).status;
  assert.deepEqual([await say('Stop!'), await say('stop and then drive on'), await say('go')], [200, 403, 403]);
  assert.deepEqual(heard.filter((m) => m.body).map((m) => m.path), ['/api/disarm-all', '/api/chats/x/message']);
});
test('on the Wi-Fi of the robot, or with the second password, control works', async () => {
  const send = (at, ip) => call(`${at}api/chats/x/message`, { ip, body: { text: 'hello' } });
  assert.deepEqual((await send(await frame(), HOME)).value.body, { text: 'hello' });
  assert.equal((await call('/api/testing/unlock', { body: { password: process.env.ADMIN_PASSWORD } })).status, 401);
  const { control } = (await call('/api/testing/unlock', { body: { password: process.env.CONTROL_PASSWORD } })).value;
  assert.equal((await send(await frame({ control }), AWAY)).status, 200);
  assert.equal((await call('/api/testing/state', { control })).value.control, true);
  assert.equal((await call('/api/testing/state')).value.control, false);
  assert.equal((await call('/api/testing/state', { ip: HOME })).value.wifi, true);
});
test('the Wi-Fi check compares networks and trusts nothing else', () => {
  const same = access.sameNetwork;
  assert(same(HOME, HOME) && !same(HOME, AWAY) && !same(null, null) && !same(HOME, null));
  assert(same('2001:db8:1:2::5', '2001:0db8:1:2:aaaa:bbbb:cccc:dddd') && !same('2001:db8:1:2::5', '2001:db8:1:3::5'));
  const from = (headers) => access.address({ headers, socket: { remoteAddress: HOME } });
  assert.equal(from({ 'x-forwarded-for': HOME }), null);
  for (const inside of ['100.64.0.3', '10.1.2.3', '::ffff:100.70.1.1', 'nonsense']) assert.equal(from({ 'x-real-ip': inside }), null, inside);
});
test('manual control: locked away from home, one driver, ends with the browser', async () => {
  let one = await wheel();
  assert.match((await until(() => one.got[0])).why, /locked/);
  one = await wheel({ ip: HOME, page: 'x.y' });
  assert.match((await until(() => one.got[0])).why, /Sign in/);
  await assert.rejects(wheel({ ip: HOME, origin: 'https://evil.example' }));
  assert(!heard.some((m) => m.manual));
  one = await wheel({ ip: HOME });
  await until(() => one.got.find((m) => m.on));
  const two = await wheel({ ip: HOME });
  assert.match((await until(() => two.got[0])).why, /else is driving/);
  robot.send(JSON.stringify({ beat: 4 }));
  await until(() => one.got.find((m) => m.beat === 4));
  one.socket.send(JSON.stringify({ drive: [0.5, 0, 4] }));
  one.socket.send(JSON.stringify({ drive: ['0.5', 0, 4] }));
  await until(() => heard.find((m) => m.drive));
  one.socket.terminate();
  await until(() => heard.find((m) => m.manual === 'end'));
  const three = await wheel({ ip: HOME });
  await until(() => three.got.find((m) => m.on));
  assert.equal((await call('/api/testing/stop', { body: {} })).status, 200);  // from anywhere, by anybody inside
  assert.match((await until(() => three.got.find((m) => m.off))).why, /STOP/);
  assert(heard.some((m) => m.path === '/api/disarm-all'));
  assert.equal((await call('/api/testing/stop', { token: null, body: {} })).status, 401);
  assert.deepEqual(heard.filter((m) => m.drive), [{ drive: [0.5, 0, 4] }]);
});
test('manual control ends when the robot is gone', async () => {
  const one = await wheel({ ip: HOME });
  await until(() => one.got.find((m) => m.on));
  robot.terminate();
  assert.match((await until(() => one.got.find((m) => m.off))).why, /lost/);
  assert.equal((await call('/api/testing/state')).value.online, false);
  assert.equal((await call(`${await frame()}api/chats`)).status, 503);
});
test('logs stay readable while the robot is off', async () => {
  const name = '2026-12-26 1800 See the living room (a1b2c3).md', text = '# See the living room\n', hash = crypto.createHash('sha256').update(text).digest('hex');
  robot.send(JSON.stringify({ reports: { [name]: hash, '../../bad.md': hash } }));
  assert.deepEqual((await until(() => heard.find((m) => m.want))).want, [name]);
  robot.send(JSON.stringify({ report: name, text }));
  robot.send(JSON.stringify({ report: '../../bad.md', text }));
  const run = { id: '20261226T230000Z_chat_a1b2c3', title: 'See the living room', began: 100, ended: 400, working: 200, driving: null, plan: true, models: { 'claude-opus-5-5': { calls: 1, input: 2, output: 3, write: 4, read: 5 } } };
  robot.send(JSON.stringify({ runs: { [name]: { ...run, secret: 1 }, '../../bad.md': run, '2026-12-26 1801 Backwards (a1b2c4).md': { ...run, ended: 1 } } }));
  await new Promise((r) => setTimeout(r, 50));
  robot.terminate();
  const { logs } = (await call('/api/testing/logs')).value;
  assert.deepEqual(logs.map((l) => l.name), [name]);
  assert.deepEqual(logs[0].run, run);
  assert.equal((await call(`/api/testing/logs/${encodeURIComponent(name)}`)).value.text, text);
});
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'), sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
test('what Towbot knows stays there while it is off, and only that', async () => {
  const other = Buffer.concat([GIF, Buffer.from('x')]), film = sha(GIF), known = { name: 'push-ball', layer: 'skill', learned: true, about: 'Push it.', status: 'proven', rooms: 2, runs: 3, tries: 4, film, drawn: 'run', best: { seconds: 9 }, room: 'Den', params: [{ name: 'distance', type: 'm', default: '0.5', x: 1 }, { type: 'm' }, 7] };
  robot.send(JSON.stringify({ memory: [known, { name: '<b>', film }, { name: 'orbit', film: sha(other), drawn: 'library' }, { name: 'wave', film: '../x', layer: 'boss', about: 7, drawn: 'soon' }] }));
  assert.deepEqual((await until(() => heard.find((m) => m.want_films))).want_films, [film, sha(other)]);
  const script = Buffer.from('<script>'), send = (name, data) => robot.send(JSON.stringify({ film: name, gif: data.toString('base64') }));
  send(film, other); send(sha(script), script); send(sha(other), other); send(film, GIF);
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
  robot.terminate();
  const { items, updated } = (await call('/api/testing/memory')).value;
  assert.deepEqual(items.map((i) => [i.name, i.layer, i.film, i.drawn]), [['push-ball', 'skill', film, 'run'], ['orbit', 'task', sha(other), 'library'], ['wave', 'task', null, 'soon']]);
  assert.deepEqual(items.map((i) => i.params), [[{ name: 'distance', type: 'm', default: '0.5' }], [], []]);
  assert.ok(updated && !('room' in items[0]) && items[0].best.seconds === 9 && items[2].about === '');
  const reply = await fetch(`${base}/api/testing/memory/${film}`, { headers: { authorization: `Bearer ${page}` } });
  assert.deepEqual([reply.headers.get('content-type'), Buffer.from(await reply.arrayBuffer())], ['image/gif', GIF]);
  assert.equal((await call(`/api/testing/memory/${sha(script)}`)).status, 404);
  robot = await plug();
  robot.send(JSON.stringify({ memory: [{ name: 'orbit', film: sha(other) }] }));
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual((await call('/api/testing/memory')).value.items.map((i) => i.name), ['orbit']);  // the other one is no longer known
  assert.equal((await call(`/api/testing/memory/${film}`)).status, 404);
  assert.equal(heard.some((m) => m.want_films), false);
});
test('rooms are kept as lines, names and notes', async () => {
  const plan = { size: [6, 4], outline: [[0, 0], [6, 0], [6, 4], [0, 4]], openings: [[6, 1, 6, 2], ['x', 1, 2, 3]], seen: [[0, 0, 6]], cell: 0.1, looks: 5,
    things: [{ at: [1, 1], shape: [[1, 1], [2, 1], [2, 2]] }, { shape: [[1, 1]] }, null], picture: 'no' };
  const rug = { kind: 'floor', label: 'Rug: wheels slip', text: 'A thick rug', sure: false, at: [3, 2, 0, 1, 2], evidence: 'who was there' };
  robot.send(JSON.stringify({ rooms: [{ name: 'Den', seen: 5, plan, robot: [1, 1, 0], notes: [rug, { text: 'By the door', at: [1e9, 0, 0, 1, 1], kind: 'boss' }, { kind: 'floor' }], chat: 'x' },
    { name: 'Hall', plan: { size: [0, 1] }, robot: [1, 1, 1] }, { name: 5 }, null] }));
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
  const { rooms, items } = (await call('/api/testing/memory')).value;
  assert.deepEqual(rooms, [
    { name: 'Den', seen: 5, robot: [1, 1, 0], plan: { size: [6, 4], outline: plan.outline, openings: [[6, 1, 6, 2]], seen: [[0, 0, 6]], cell: 0.1, looks: 5, things: [[[1, 1], [2, 1], [2, 2]]] },
      notes: [{ kind: 'floor', label: 'Rug: wheels slip', text: 'A thick rug', sure: false, at: [3, 2, 0, 1, 2] }, { kind: 'landmark', label: '', text: 'By the door', sure: false, at: null }] },
    { name: 'Hall', seen: null, plan: null, robot: null, notes: [] }]);
  assert.deepEqual(items.map((i) => i.name), ['orbit']);  // the other list stays
});
test('the maps of earlier runs stay there while Towbot is off, also when it has forgotten them', async () => {
  const PNG = Buffer.from('89504e470d0a1a0a00', 'hex'), scan = Buffer.concat([Buffer.from([1, 0, 0, 0]), Buffer.alloc(13)]);
  const about = (id, n) => ({ id, n, began: 5, saved: 9, cell: 0.05, size: [490, 519], origin: [-5, -10], at: [1, 2, 3], area: 137.3, secret: 1 });
  const [old, now] = ['20261229T041756Z-aaaaaaaa', '20261230T041756Z-bbbbbbbb'], [one, two] = ['1'.repeat(16), '2'.repeat(16)];
  const send = (value, map = PNG, points = null) => robot.send(JSON.stringify({ environment: value, map: map.toString('base64'), scan: points && points.toString('base64') }));
  const wanted = async () => { const said = await until(() => heard.find((m) => m.want_environments)); heard = heard.filter((m) => m !== said); return said.want_environments; };
  const listed = async () => (await call('/api/testing/environments')).value.environments;
  robot.send(JSON.stringify({ environments: { [old]: one, [now]: one, '../x': one, [`${now}x`]: one } }));
  assert.deepEqual(await wanted(), [old, now]);  // numbered as they come
  send(about('../x', one)); send(about(now, one), Buffer.from('<script>')); send({ ...about(now, one), size: [1e9, 1] });
  send(about(old, one), PNG, scan); send(about(now, one), PNG, scan.subarray(0, 12));
  for (let i = 0; i < 100 && (await listed()).length < 2; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual((await listed()).map((e) => [e.id, e.points, e.secret]), [[now, 0, undefined], [old, 1, undefined]]);
  const post = async (id, what, body, token = page) => { const reply = await call(`/api/testing/environments/${id}/${what}`, { token, body }); return [reply.status, reply.value?.environment]; };
  const place = { at: [1, 2, 0.5], size: [2, 1] };
  assert.deepEqual((await listed()).map((e) => [e.number, e.name]), [[2, ''], [1, '']]);
  assert.equal((await post(now, 'name', { name: '  Home,\n 1st floor ' }))[1].name, 'Home, 1st floor');
  const [, { edits }] = await post(now, 'things', { label: 'Coffee table', ...place }), [mine] = Object.keys(edits);
  assert.deepEqual(edits[mine], { label: 'Coffee table', ...place });
  assert.equal((await post(now, 'things', { id: mine, label: 'Desk', ...place }))[1].edits[mine].label, 'Desk');
  await post(now, 'things', { id: `n${'a'.repeat(12)}`, gone: true, ...place });
  for (const bad of [{ label: ' ', ...place }, { label: 'x', at: [1, 2], size: [1, 1] }, { label: 'x', at: [1, 2, 3], size: [1, -1] }, { id: '__proto__', label: 'x', ...place }, { id: `w${'0'.repeat(12)}`, label: 'x', ...place }]) assert.equal((await post(now, 'things', bad))[0], 400);
  assert.equal((await post('20200101T000000Z-aaaaaaaa', 'name', { name: 'x' }))[0], 404);
  assert.equal((await post(now, 'name', { name: 'x' }, null))[0], 401);
  send({ ...about(now, two), usage: { chats: 1, runs: [{ id: '2026_chat_1', title: 'A\nlap', began: 5, ended: 9, working: 3, driving: -1, models: {}, secret: 1 }, { id: '../x', began: 1, ended: 2 }, { id: 'y', began: 3, ended: 2 }], models: { 'claude-opus-5-5': { calls: 3, input: 1, output: 2, write: 3, read: 4, x: 5 }, '<b>': { calls: 1, input: 1, output: 1, write: 1, read: 1 }, bad: { calls: -1 } } }, things: [{ id: `n${'a'.repeat(12)}`, label: 'Sofa', ...place }, { id: 'x', label: 'y', ...place }, { id: `n${'b'.repeat(12)}`, label: '', ...place }] });  // a newer state undoes none of it
  for (let i = 0; i < 100 && (await listed())[0].n !== two; i += 1) await new Promise((r) => setTimeout(r, 10));
  const [newer] = await listed();
  assert.deepEqual([newer.name, newer.number, newer.things.map((t) => t.label), Object.keys(newer.edits).length], ['Home, 1st floor', 2, ['Sofa'], 2]);
  assert.deepEqual(newer.usage, { chats: 1, runs: [{ id: '2026_chat_1', title: 'A lap', began: 5, ended: 9, working: 3, driving: null, plan: false, models: {} }], models: { 'claude-opus-5-5': { calls: 3, input: 1, output: 2, write: 3, read: 4 } } });
  assert.deepEqual(Object.keys((await post(now, 'things', { restore: true }))[1].edits), [mine]);
  assert.deepEqual((await post(now, 'things', { id: mine, gone: true, ...place }))[1].edits, {});
  send(about(now, one)); for (let i = 0; i < 100 && (await listed())[0].n !== one; i += 1) await new Promise((r) => setTimeout(r, 10));
  robot.send(JSON.stringify({ environments: { [now]: two } }));  // it has grown, and the old one is gone from the robot
  assert.deepEqual(await wanted(), [now]);
  robot.close();
  assert.equal((await listed()).length, 2);
  const get = (path) => fetch(`${base}/api/testing/environments/${path}`, { headers: { authorization: `Bearer ${page}` } });
  const map = await get(`${old}/map`);
  assert.deepEqual([map.headers.get('content-type'), Buffer.from(await map.arrayBuffer())], ['image/png', PNG]);
  assert.deepEqual(Buffer.from(await (await get(`${old}/scan`)).arrayBuffer()), scan);
  for (const path of [`${now}/scan`, `${old}/about`, `${old.replace('a', 'b')}/map`]) assert.equal((await get(path)).status, 404, path);
});
test('text is cut between whole characters', () => {
  const [item] = require('./memory').clean([{ name: 'a', about: `\0${'x'.repeat(299)}😀y`, warning: 'a\ud83d' }]);
  assert.deepEqual([item.about, item.warning], [`${'x'.repeat(299)}😀`, 'a']);
});
test('without any variables the built-in password shows things, and the fingerprint knows the robot', async () => {
  const { ADMIN_PASSWORD, CONTROL_PASSWORD, ROBOT_KEY } = process.env, print = require('./robot-key.json'), before = print.sha256;
  try {
    for (const name of ['ADMIN_PASSWORD', 'CONTROL_PASSWORD', 'ROBOT_KEY']) delete process.env[name];
    const { token } = (await call('/api/login', { token: null, body: { password: '0612' } })).value;
    assert.equal((await call('/api/testing/state', { token })).value.unlockable, false);
    const at = await frame({ token });
    assert.equal((await call(`${at}api/chats/x/arm`, { body: {} })).status, 403);
    const knows = (key) => access.robotKey({ headers: { authorization: `Bearer ${key}` } });
    print.sha256 = '';
    assert.equal(knows(KEY), false);
    print.sha256 = crypto.createHash('sha256').update(KEY).digest('hex');
    assert.deepEqual([knows(KEY), knows('x'.repeat(40)), knows(print.sha256), knows('')], [true, false, false, false]);
  } finally { print.sha256 = before; Object.assign(process.env, { ADMIN_PASSWORD, CONTROL_PASSWORD, ROBOT_KEY }); }
});
test('the figures of a log come from its own lines', () => {
  const { figures } = require('./logs');
  assert.deepEqual(figures('# Kitchen, 9 asks · 9 moves\n\nSaturday, 19:52 EST · Room: Hall · 12 asks · 104 moves, 31.6 m driven\n\n> - Stopped or refused: no\n- Stopped or refused 3 times: no room to turn\n- Stopped or refused: something 0.6 m ahead\n'),
    { asks: 12, moves: 104, metres: 31.6, stops: 4 });
  assert.deepEqual(figures('# Hello\n\nSaturday · 1 ask · no driving\n'), { asks: 1, moves: 0, metres: 0, stops: 0 });
  assert.deepEqual(figures(''), { asks: 0, moves: 0, metres: 0, stops: 0 });
});
test('with a database a log is read once, and again when it changes', async () => {
  const { pool } = require('../db'), store = require('./logs'), query = pool.query, read = [];
  const row = { name: 'x', hash: 'one', updated: 1, body: 'Saturday · 2 asks · 3 moves, 1.5 m driven' };
  pool.query = async (text, values) => {
    if (/^SELECT name, hash, updated/.test(text)) return { rows: [{ name: row.name, hash: row.hash, updated: row.updated }] };
    if (/^SELECT name, hash, body/.test(text)) { read.push(values[0]); return { rows: [row] }; }
    return { rows: [] };
  };
  process.env.DATABASE_URL = 'pretend';
  try {
    for (let i = 0; i < 2; i += 1) assert.deepEqual(await store.list(), [{ name: 'x', updated: 1, asks: 2, moves: 3, metres: 1.5, stops: 0 }]);
    Object.assign(row, { hash: 'two', body: 'Saturday · 4 asks · no driving' });
    assert.equal((await store.list())[0].asks, 4);
    assert.deepEqual(read, [['x'], ['x']]);
  } finally { pool.query = query; delete process.env.DATABASE_URL; }
});
test('a list survives a database that is away for a moment, and the newest one wins', async () => {
  const { pool } = require('../db'), query = pool.query, rows = new Map(), film = sha(GIF);
  let away = 1, tried = 0;
  pool.query = async (text, values) => {
    if (/^INSERT INTO testing_memory/.test(text)) {
      tried += 1;
      if (away-- > 0) throw new Error('no connection');
      rows.set(values[0], { id: values[0], items: JSON.parse(values[1]), updated: new Date() });
    }
    return { rows: /^SELECT id, items/.test(text) ? [...rows.values()] : [] };
  };
  process.env.DATABASE_URL = 'pretend';
  try {
    robot.send(JSON.stringify({ memory: [{ name: 'orbit', film }] }));
    robot.send(JSON.stringify({ rooms: [{ name: 'Den' }] }));
    await until(() => rows.has(1) && rows.has(2) && heard.some((m) => m.want_films));
    assert.equal(tried, 3);
    assert.deepEqual((await call('/api/testing/memory')).value.rooms.map((r) => r.name), ['Den']);
    away = 1;
    robot.send(JSON.stringify({ memory: [{ name: 'old' }] }));
    await until(() => tried === 4);
    robot.send(JSON.stringify({ memory: [{ name: 'new' }] }));
    await until(() => tried === 5);
    await new Promise((r) => setTimeout(r, 1300));  // the older one doesn't come back
    assert.deepEqual([rows.get(1).items.map((i) => i.name), tried], [['new'], 5]);
  } finally { pool.query = query; delete process.env.DATABASE_URL; }
});
test('a list is written down even after a long time without the database', async (t) => {
  const { pool } = require('../db'), query = pool.query, waits = [];
  let away = 9, kept = null;
  const wait = global.setTimeout;
  t.mock.method(global, 'setTimeout', (done, ms, ...more) => (ms >= 1000 ? (waits.push(ms), wait(done, 0)) : wait(done, ms, ...more)));
  pool.query = async (text, values) => {
    if (/^INSERT INTO testing_memory/.test(text)) {
      if (away-- > 0) throw new Error('no connection');
      kept = JSON.parse(values[1]);
    }
    return { rows: [] };
  };
  process.env.DATABASE_URL = 'pretend';
  try {
    robot.send(JSON.stringify({ rooms: [{ name: 'Den' }] }));
    await until(() => kept);
    assert.equal(kept[0].name, 'Den');
    assert.deepEqual(waits.filter((ms) => ms !== 5000).slice(-5), [256000, 300000, 300000, 300000, 300000]);
  } finally { pool.query = query; delete process.env.DATABASE_URL; }
});
test('only the robot with the right key can be the robot', async () => {
  await assert.rejects(plug('wrong'.repeat(10)));
  assert.equal((await call('/api/testing/state')).value.online, true);
});
