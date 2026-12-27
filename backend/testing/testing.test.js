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
    for (const path of ['/api/admin/contacts', '/api/admin/analytics', '/api/testing/state', '/api/testing/logs']) assert.equal((await call(path, { token })).status, 401, path);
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
  await new Promise((r) => setTimeout(r, 50));
  robot.terminate();
  assert.deepEqual((await call('/api/testing/logs')).value.logs.map((l) => l.name), [name]);
  assert.equal((await call(`/api/testing/logs/${encodeURIComponent(name)}`)).value.text, text);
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
test('only the robot with the right key can be the robot', async () => {
  await assert.rejects(plug('wrong'.repeat(10)));
  assert.equal((await call('/api/testing/state')).value.online, true);
});
