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
let base, robot, heard, page, says = 200;  // how the robot answers

const call = async (path, { ip = AWAY, body, token = page, control, method, who } = {}) => {
  const reply = await fetch(base + path, { method: method || (body ? 'POST' : 'GET'), body: body && JSON.stringify(body), headers: {
    'x-real-ip': ip, 'content-type': 'application/json', ...(token && { authorization: `Bearer ${token}` }), ...(control && { 'x-control': control }), ...(who && { 'x-page': who }) } });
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
      socket.send(JSON.stringify({ id: message.id, status: says, type: 'application/json' }));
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
  socket.send(JSON.stringify({ page: 'page' in options ? options.page : page, control: options.control, who: options.who }));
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
    assert.equal((await call('/api/testing/unlock', { token: short, body: { password: '4711' } })).status, 401);
    assert.equal((await call('/api/testing/state', { token: short })).value.unlockable, false);
    process.env.ADMIN_PASSWORD = ADMIN_PASSWORD;
    process.env.CONTROL_PASSWORD = ADMIN_PASSWORD;
    const token = access.sign({ kind: 'page' }, 5);
    assert.equal((await call('/api/testing/unlock', { token, body: { password: ADMIN_PASSWORD } })).status, 401);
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
test('the chat can be used from elsewhere with its password, only while somebody at home supervises', async () => {
  const { control } = (await call('/api/testing/unlock', { body: { password: '1659' } })).value, at = await frame({ control });
  const say = async (path = 'api/chats/x/message', ip = AWAY) => (await call(at + path, { ip, body: { text: 'go' } })).status;
  const watch = async (on, options) => (await call('/api/testing/supervise', { ip: HOME, body: { page: 'page-at-home', on }, ...options })).status;
  const state = async () => { const { control: all, invited, supervised } = (await call('/api/testing/state', { control })).value; return [all, invited, supervised]; };
  assert.deepEqual([await say(), await state()], [403, [false, true, false]]);
  assert.deepEqual([await watch(true, { ip: AWAY }), await watch(true, { token: null }), await watch(true, { body: { on: true } }), await say()], [403, 401, 400, 403]);
  assert.deepEqual([await watch(true), await say(), await say('api/chats'), await say('api/chats/x/arm'), await state()], [200, 200, 200, 200, [false, true, true]]);
  assert.deepEqual([await say('api/rooms/x/delete'), await say(`api/lessons/${'a'.repeat(12)}/forget`), await say('api/live/things')], [403, 403, 403]);
  assert.equal((await call(`${await frame()}api/chats/x/message`, { body: { text: 'go' } })).status, 403);  // without that password
  const { got } = await wheel({ control });
  assert.match((await until(() => got.find((m) => m.off))).why, /locked/);  // manual control has no collision guard
  assert.deepEqual([await watch(false), await say()], [200, 403]);
  const real = Date.now;
  try { await watch(true); Date.now = () => real() + 26000; assert.equal(await say(), 403); } finally { Date.now = real; }  // the page at home was closed
  await watch(true);
  robot.terminate();
  await until(() => robot.readyState === 3);
  await new Promise((r) => setTimeout(r, 20));
  robot = await plug();
  assert.equal(await say(), 403);
});
let LAPTOP, PHONE, pages = 0;
const sit = async (who = LAPTOP, ip = HOME) => {  // a page that is open
  const socket = new WebSocket(base.replace('http', 'ws') + '/here', { headers: { origin: SITE, 'x-real-ip': ip } });
  await once(socket, 'open');
  socket.send(JSON.stringify({ page, who }));
  await new Promise((r) => setTimeout(r, 30));
  return socket;
};
const pair = async () => {
  await call('/api/testing/stop', { ip: HOME, body: {} });  // ends what the test before left
  [LAPTOP, PHONE] = [`laptop-page-${pages += 1}`, `phone-page-${pages}`];
  const { control } = (await call('/api/testing/unlock', { body: { password: '1659' } })).value;
  const phone = { control, who: PHONE }, laptop = { ip: HOME, who: LAPTOP }, home = await frame(laptop), away = await frame(phone);
  return { phone, laptop, arm: async (path = 'api/chats/x/arm') => (await call(home + path, { ip: HOME, body: {} })).status,
    atHome: async (path = 'api/chats/x/message') => (await call(home + path, { ip: HOME, body: { text: 'go' } })).status,
    onPhone: async (path = 'api/chats/x/message') => (await call(away + path, { body: { text: 'go' } })).status,
    take: async (who, on = true) => (await call('/api/testing/take', { ...who, body: { on } })).status,
    state: async (who) => { const { control: may, handover } = (await call('/api/testing/state', who)).value; return [may, handover]; } };
};
test('what was armed on a laptop at home can be taken over completely from elsewhere', async () => {
  const { phone, laptop, arm, atHome, onPhone, take, state } = await pair(), here = await sit();
  assert.deepEqual([await take(phone), await onPhone(), await state(phone)], [409, 403, [false, null]]);  // not armed
  says = 400;
  try { await arm(); assert.equal(await take(phone), 409); } finally { says = 200; }  // the robot refused to arm
  assert.equal(await arm(), 200);
  assert.deepEqual([await state(laptop), await state(phone)], [[true, { mine: true, boss: null }], [false, { mine: false, boss: null }]]);
  assert.equal(await onPhone(), 403);  // not by itself
  assert.deepEqual([await take({ who: PHONE }), await take({ control: phone.control })], [403, 400]);  // without the password, without a name
  assert.equal(await take(phone), 200);
  for (const path of ['api/chats', 'api/chats/x/message', 'api/chats/x/arm', 'api/rooms/x/delete', `api/lessons/${'a'.repeat(12)}/forget`]) assert.deepEqual([await onPhone(path), await atHome(path)], [200, 403], path);
  assert.deepEqual([await state(laptop), await state(phone)], [[false, { mine: true, boss: 'other' }], [true, { mine: false, boss: 'me' }]]);
  assert.equal(await onPhone('api/disarm-all'), 200);  // its own STOP doesn't end it
  assert.equal(await onPhone(), 200);
  assert.equal(await take(laptop), 200);  // taken back
  assert.deepEqual([await onPhone(), await atHome()], [403, 200]);
  assert.equal(await take(phone), 200);
  assert.equal(await take(phone, false), 200);  // given back
  assert.deepEqual([await onPhone(), await atHome()], [403, 200]);
  await take(phone);
  assert.equal(await atHome('api/disarm-all'), 200);  // STOP at home ends it
  assert.deepEqual([await onPhone(), await take(phone), await atHome()], [403, 409, 200]);
  await arm(); await take(phone);
  assert.equal((await call('/api/testing/stop', { ...laptop, body: {} })).status, 200);
  assert.equal(await onPhone(), 403);
  here.terminate();
});
test('it ends when the laptop is gone, on another Wi-Fi, or asleep, and when the robot was away for long', async () => {
  const { phone, arm, onPhone, take } = await pair(), real = Date.now;
  await arm();
  assert.equal(await take(phone), 409);  // no page of the laptop is connected
  const far = await sit(LAPTOP, AWAY);
  await arm();
  assert.equal(await take(phone), 409);
  far.terminate();
  let here = await sit();
  await arm(); await take(phone);
  assert.equal(await onPhone(), 200);
  await new Promise((r) => setTimeout(r, 3300));  // it answers the pings
  assert.equal(await onPhone(), 200);
  const { socket, got } = await wheel(phone);
  await until(() => got.find((m) => m.on));
  here.terminate();
  try {
    Date.now = () => real() + 13000;
    assert.equal(await onPhone(), 403);
    for (let i = 0; i < 150 && !got.some((m) => m.off); i += 1) await new Promise((r) => setTimeout(r, 10));
    assert.match(got.find((m) => m.off).why, /no longer connected/);  // driving by hand too
  } finally { Date.now = real; socket.terminate(); }
  here = await sit();
  assert.equal(await onPhone(), 403);  // it has to be armed again there
  await arm(); await take(phone);
  const again = async (later) => {
    robot.terminate();
    for (let i = 0; i < 100 && (await call('/api/testing/state')).value.online; i += 1) await new Promise((r) => setTimeout(r, 10));
    const wait = Date.now;
    if (later) Date.now = () => wait() + 61000;
    try { robot = await plug(); if (later) { here.terminate(); here = await sit(); } return await onPhone(); } finally { Date.now = wait; }
  };
  assert.equal(await again(false), 200);  // a short gap
  assert.equal(await again(true), 403);
  here.terminate();
});
test('driving by hand can be taken over, and only by the one who took over', async () => {
  const { phone, laptop, arm, take } = await pair(), here = await sit();
  await arm();
  const one = await wheel(laptop);
  await until(() => one.got.find((m) => m.on));
  const early = await wheel(phone);
  assert.match((await until(() => early.got[0])).why, /locked/);
  await take(phone);
  assert.match((await until(() => one.got.find((m) => m.off))).why, /took over/);
  const two = await wheel(phone);
  await until(() => two.got.find((m) => m.on));
  const three = await wheel(laptop);
  assert.match((await until(() => three.got[0])).why, /taken over/);
  await take(laptop);
  await until(() => two.got.find((m) => m.off));
  here.terminate();
});
test('the page knows which map is being made, and which software the robot has', async () => {
  const id = '20261230T041756Z-f1de1d53', state = async () => (await call('/api/testing/state')).value;
  robot.send(JSON.stringify({ version: { commit: 'c5a4876'.padEnd(40, '0'), at: 1798700000 } }));
  robot.send(JSON.stringify({ environments: {}, now: id }));
  for (let i = 0; i < 100 && !(await state()).mapping; i += 1) await new Promise((r) => setTimeout(r, 10));
  const { mapping, version } = await state();
  assert.deepEqual([mapping, version], [id, { commit: 'c5a4876', at: 1798700000 }]);
  robot.terminate();
  for (let i = 0; i < 100 && (await state()).online; i += 1) await new Promise((r) => setTimeout(r, 10));
  assert.equal((await state()).mapping, null);
});
test('maps of one place are one environment, with one name', async () => {
  const here = require('./environments'), ids = [1, 2, 3, 4].map((n) => `2030010${n}T000000Z-aaaaaaaa`), png = '\x89PNG\r\n\x1a\n';
  const one = (id, more) => ({ id, n: 'a'.repeat(16), began: 1, saved: 2, cell: 0.05, size: [1, 1], origin: [0, 0], area: 9, ...more });
  try {
    for (const [i, id] of ids.entries()) await here.save(one(id, i === 2 ? { place: ids[0] } : i === 3 ? { place: '../x' } : {}), Buffer.from(png, 'latin1').toString('base64'));
    const now = async () => (await here.list()).filter((e) => ids.includes(e.id)).reverse().map((e) => [ids.indexOf(e.place), e.name]);
    assert.deepEqual(await now(), [[0, ''], [1, ''], [0, ''], [3, '']]);
    await here.rename(ids[2], 'Home');
    assert.deepEqual(await now(), [[0, 'Home'], [1, ''], [0, 'Home'], [3, '']]);
    await here.rename(ids[3], 'Home');  // somebody says that it is the same place
    assert.deepEqual(await now(), [[0, 'Home'], [1, ''], [0, 'Home'], [0, 'Home']]);
    assert.equal(new Set((await here.list()).filter((e) => e.name === 'Home').map((e) => e.number)).size, 1);
    assert.equal(await here.rename('20200101T000000Z-aaaaaaaa', 'x'), null);
  } finally { ids.forEach((id) => here.kept.delete(id)); }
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
test('a late answer about the last driving does not end the next one, and a lost page may begin again', async () => {
  const number = () => heard.filter((m) => m.manual === 'begin').at(-1).number, started = (many) => until(() => heard.filter((m) => m.manual === 'begin').length === many);
  const before = heard.filter((m) => m.manual === 'begin').length, one = await wheel({ ip: HOME, who: 'page-one-1' });
  await started(before + 1);
  const first = number(), two = await wheel({ ip: HOME, who: 'page-one-1' });   // the same page: its first connection is dead
  await started(before + 2);
  assert(one.got.some((m) => m.off) && number() !== first);
  robot.send(JSON.stringify({ manual: 'off', why: 'old', number: first }));
  await new Promise((r) => setTimeout(r, 50));
  assert(!two.got.some((m) => m.off));
  robot.send(JSON.stringify({ manual: 'off', why: 'new', number: number() }));
  assert.equal((await until(() => two.got.find((m) => m.off))).why, 'new');
});
test('what is no object does not end the server', async () => {
  for (const path of ['/drive', '/here']) {
    const socket = new WebSocket(`${base.replace('http', 'ws')}${path}`, { headers: { origin: SITE } });
    await new Promise((done) => { socket.on('open', () => socket.send('null')); socket.on('close', done); });
  }
  assert.equal((await call('/api/testing/state')).status, 200);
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
test('rooms are kept as names and notes', async () => {
  const rug = { kind: 'floor', label: 'Rug: wheels slip', text: 'A thick rug', sure: false, at: [3, 2, 0, 1, 2], evidence: 'who was there' };
  robot.send(JSON.stringify({ rooms: [{ id: 'den', name: 'Den', aliases: ['Study', 7], seen: 5, notes: [rug, { text: 'By the door', kind: 'boss' }, { kind: 'floor' }], chat: 'x' },
    { id: '../x', name: 'Hall', plan: { size: [6, 4] }, robot: [1, 1, 1] }, { name: 5 }, null] }));  // the second one as an older robot sends it
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
  const { rooms, items } = (await call('/api/testing/memory')).value;
  assert.deepEqual(rooms, [
    { id: 'den', name: 'Den', aliases: ['Study'], seen: 5,
      notes: [{ kind: 'floor', label: 'Rug: wheels slip', text: 'A thick rug', sure: false }, { kind: 'landmark', label: '', text: 'By the door', sure: false }] },
    { id: null, name: 'Hall', aliases: [], seen: null, notes: [] }]);
  assert.deepEqual(items.map((i) => i.name), ['orbit']);  // the other list stays
});
const LESSONS = ['a', 'b', 'c'].map((letter) => letter.repeat(12)), [STUCK, WAIT, SLOW] = LESSONS;
const teach = async (rooms, everywhere) => {
  robot.send(JSON.stringify({ rooms }));
  if (everywhere) robot.send(JSON.stringify({ everywhere }));
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
};
const taught = async () => { const { rooms, everywhere } = (await call('/api/testing/memory')).value; return [rooms.flatMap((r) => r.notes.map((n) => n.lesson)), everywhere.map((one) => one.lesson)]; };
const DEN = [{ id: 'den', name: 'Den', notes: [{ kind: 'tight_spot', text: 'Back out', sure: true, lesson: STUCK }, { kind: 'floor', text: 'A rug', sure: true }] }];
const ALL = [{ lesson: WAIT, text: 'Wait for the cat' }, { lesson: SLOW, text: 'Turn slowly' }];
test('what people taught Towbot is kept with its id, and only that', async () => {
  assert.deepEqual((await call('/api/testing/memory')).value.everywhere, []);  // an older robot doesn't send it
  const odd = [true, 'x', STUCK.toUpperCase(), `${STUCK}0`, '../rooms', { toString: () => STUCK }, null];
  await teach([{ ...DEN[0], notes: [...DEN[0].notes, ...odd.map((lesson, i) => ({ kind: 'user', text: `odd ${i}`, sure: true, lesson }))] }],
    [{ ...ALL[0], text: `\0${'x'.repeat(400)}`, said: 'the words of a person', time: 5 }, ...odd.map((lesson) => ({ lesson, text: 'odd' })), { lesson: SLOW, text: '' }, { lesson: SLOW, text: 7 }, null, 5, ALL[1], ...Array(200).fill(ALL[1])]);
  robot.terminate();
  const { rooms, everywhere } = (await call('/api/testing/memory')).value;
  assert.deepEqual(rooms[0].notes.slice(0, 2), DEN[0].notes.map((note) => ({ kind: note.kind, label: '', text: note.text, sure: true, ...(note.lesson && { lesson: note.lesson }) })));
  assert.deepEqual(rooms[0].notes.slice(2).map((note) => [note.text, 'lesson' in note]), odd.map((_, i) => [`odd ${i}`, false]));
  assert.deepEqual(everywhere.slice(0, 2), [{ lesson: WAIT, text: 'x'.repeat(300) }, ALL[1]]);
  assert.ok(everywhere.length < 100);
  robot = await plug();
  await teach([{ ...DEN[0], notes: Array.from({ length: 80 }, (_, i) => ({ text: `note ${i}`, ...(i > 59 && { lesson: String(i).padStart(12, '0') }) })) }], 'nonsense');
  assert.deepEqual((await taught()).map((some) => some.filter(Boolean).length), [20, 0]);  // 60 notes and 20 lessons, the most that a room has
});
test('what went wrong is shown with its cause and what changed, and can be forgotten', async () => {
  const note = { lesson: STUCK, activity: 'house-loop', room: 'Kitchen', cause: 'The post is too low', change: 'Keep left', times: 2, solved: false };
  assert.deepEqual((await call('/api/testing/memory')).value.failures, []);  // an older robot doesn't send it
  robot.send(JSON.stringify({ failures: [{ ...note, what: 'the words of a person' }, { ...note, lesson: 'x' }, { ...note, change: '' }, null, { ...note, lesson: WAIT, solved: 'yes', room: null }] }));
  const seen = async () => (await call('/api/testing/memory')).value.failures;
  await until(() => robot.bufferedAmount === 0);
  await new Promise((r) => setTimeout(r, 50));
  assert.deepEqual(await seen(), [note, { ...note, lesson: WAIT, room: '' }]);
  assert.equal((await call(`/api/testing/lessons/${STUCK}/forget`, { ip: HOME, body: {} })).status, 200);
  assert.deepEqual((await seen()).map((one) => one.lesson), [WAIT]);
});
test('forgetting a lesson needs the permission to control, and it is gone at once', async () => {
  await teach(DEN, ALL);
  const forget = (id, options) => call(`/api/testing/lessons/${id}/forget`, { body: {}, ...options });
  assert.equal((await forget(STUCK, { token: null })).status, 401);
  const refused = [await forget(STUCK), await forget(STUCK, { control: 'x.y' }), await call(`${await frame()}api/lessons/${STUCK}/forget`, { body: {} })];
  for (const { status, value } of refused) assert.ok(status === 403 && /locked/.test(value.error));
  for (const id of ['x', STUCK.toUpperCase(), `${STUCK}0`, '..%2frooms']) assert.equal((await forget(id, { ip: HOME })).status, 404, id);
  assert(!heard.some((m) => m.path));  // the robot heard of none of it
  says = 404;
  try { assert.equal((await forget(STUCK, { ip: HOME })).status, 404); } finally { says = 200; }
  assert.deepEqual(await taught(), [[STUCK, undefined], [WAIT, SLOW]]);
  const { control } = (await call('/api/testing/unlock', { body: { password: process.env.CONTROL_PASSWORD } })).value;
  assert.deepEqual((await forget(STUCK, { control })).value, { path: `/api/lessons/${STUCK}/forget`, body: {} });
  assert.deepEqual(await taught(), [[undefined], [WAIT, SLOW]]);
  assert.equal((await call(`${await frame()}api/lessons/${WAIT}/forget`, { ip: HOME, body: {} })).status, 200);  // on the robot's own page
  assert.deepEqual(await taught(), [[undefined], [SLOW]]);
  await teach([{ ...DEN[0], notes: DEN[0].notes.slice(1) }], ALL.slice(1));
  assert.deepEqual(await taught(), [[undefined], [SLOW]]);
  robot.terminate();
  await until(() => robot.readyState === 3);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([(await forget(SLOW, { control })).status, (await taught())[1]], [503, [SLOW]]);
});
test('a database from before the lessons goes on working, and lessons are kept in it', async () => {
  const { pool } = require('../db'), query = pool.query, rows = new Map(), made = [];
  rows.set(2, { id: 2, items: [{ id: 'den', name: 'Den', aliases: [], seen: 5, notes: [{ kind: 'floor', label: '', text: 'A rug', sure: true }] }], updated: new Date(5) });
  pool.query = async (text, values) => {
    if (/^(CREATE|ALTER|DROP)/.test(text)) made.push(text);
    if (/^INSERT INTO testing_memory/.test(text)) rows.set(values[0], { id: values[0], items: JSON.parse(values[1]), updated: new Date() });
    return { rows: /^SELECT id, items/.test(text) ? [...rows.values(), { id: 9, items: ['of a newer version'], updated: new Date(6) }] : [] };
  };
  process.env.DATABASE_URL = 'pretend';
  try {
    assert.deepEqual(await taught(), [[undefined], []]);
    await teach(DEN, ALL);
    assert.deepEqual([rows.get(3).items, await taught()], [ALL, [[STUCK, undefined], [WAIT, SLOW]]]);
    for (const id of [STUCK, SLOW]) assert.equal((await call(`/api/testing/lessons/${id}/forget`, { ip: HOME, body: {} })).status, 200);
    await until(() => rows.get(3).items.length === 1);
    assert.deepEqual(await taught(), [[undefined], [WAIT]]);
    assert.ok([...rows.keys()].sort().join() === '2,3' && !/ALTER|DROP/.test(made.join()));
  } finally { pool.query = query; delete process.env.DATABASE_URL; }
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
  send({ ...about(now, two), usage: { chats: 1, runs: [{ id: '2026_chat_1', title: 'A\nlap', began: 5, ended: 9, working: 3, driving: -1, models: {}, secret: 1 }, { id: '../x', began: 1, ended: 2 }, { id: 'y', began: 3, ended: 2 }], models: { 'claude-opus-5-5': { calls: 3, input: 1, output: 2, write: 3, read: 4, x: 5 }, '<b>': { calls: 1, input: 1, output: 1, write: 1, read: 1 }, bad: { calls: -1 } } }, things: [{ id: `n${'a'.repeat(12)}`, label: 'Sofa', ...place }, { id: 'x', label: 'y', ...place }, { id: `n${'b'.repeat(12)}`, label: '', ...place }],
    rooms: [{ id: 'den', name: ' Den ', spots: [[1, 2], [1, 'x'], [3, 4, 5], [-6, 7.5]], notes: 'x' }, { id: '../den', name: 'x', spots: [[1, 2]] }, { id: 'hall', name: 'Hall', spots: [] }, null] });  // a newer state undoes none of it
  for (let i = 0; i < 100 && (await listed())[0].n !== two; i += 1) await new Promise((r) => setTimeout(r, 10));
  const [newer, older] = await listed();
  assert.deepEqual([newer.name, newer.number, newer.things.map((t) => t.label), Object.keys(newer.edits).length], ['Home, 1st floor', 2, ['Sofa'], 2]);
  assert.deepEqual([older.rooms, newer.rooms], [null, [{ id: 'den', name: 'Den', spots: [[1, 2], [-6, 7.5]] }]]);
  assert.deepEqual(newer.usage, { chats: 1, runs: [{ id: '2026_chat_1', title: 'A lap', began: 5, ended: 9, working: 3, driving: null, plan: false, models: {} }], models: { 'claude-opus-5-5': { calls: 3, input: 1, output: 2, write: 3, read: 4 } } });
  assert.deepEqual(Object.keys((await post(now, 'things', { restore: true }))[1].edits), [mine]);
  assert.deepEqual((await post(now, 'things', { id: mine, gone: true, ...place }))[1].edits, {});
  send(about(now, one)); for (let i = 0; i < 100 && (await listed())[0].n !== one; i += 1) await new Promise((r) => setTimeout(r, 10));
  robot.send(JSON.stringify({ environments: { [now]: two } }));  // it has grown, and the old one is gone from the robot
  assert.deepEqual(await wanted(), [now]);
  const here = require('./environments'), before = about(old, one);
  assert.deepEqual(await here.missing({ [old]: one, [now]: one }), []);
  await here.save(before, PNG.toString('base64'), scan.toString('base64'));
  delete here.kept.get(old).about.rooms; delete here.kept.get(old).about.full;  // as an earlier version of this website kept it
  assert.deepEqual(await here.missing({ [old]: one, [now]: one }), [old]);
  await here.save(before, PNG.toString('base64'), scan.toString('base64'));
  assert.deepEqual(await here.missing({ [old]: one, [now]: one }), []);
  robot.close();
  assert.equal((await listed()).length, 2);
  const get = (path) => fetch(`${base}/api/testing/environments/${path}`, { headers: { authorization: `Bearer ${page}` } });
  const map = await get(`${old}/map`);
  assert.deepEqual([map.headers.get('content-type'), Buffer.from(await map.arrayBuffer())], ['image/png', PNG]);
  assert.deepEqual(Buffer.from(await (await get(`${old}/scan`)).arrayBuffer()), scan);
  for (const path of [`${now}/scan`, `${old}/about`, `${old.replace('a', 'b')}/map`]) assert.equal((await get(path)).status, 404, path);
});
test('a full 3D scan comes by itself, is offered once it is here, and is asked for again if it got lost', async () => {
  const here = require('./environments'), zlib = require('zlib'), png = Buffer.from('89504e470d0a1a0a00', 'hex').toString('base64');
  const id = '20270102T041756Z-cccccccc', n = '3'.repeat(16), scan = { n: 'abcdef01', points: 1, at: 9, shots: 12, spots: 1, cell: 0.02 };
  const about = { id, n, began: 5, saved: 9, cell: 0.05, size: [490, 519], origin: [-5, -10], area: 1, full: { ...scan, seconds: 40 } };
  const raw = Buffer.alloc(16 + 9); raw.write('TBS1'); raw.writeUInt32LE(1, 4);
  const file = zlib.deflateSync(raw), one = async () => (await here.list()).find((e) => e.id === id);
  assert.equal(await here.save(about, png, null), id);  // it wants the file
  assert.deepEqual([(await one()).full, (await one()).coming, await here.file(id, 'full')], [null, true, null]);
  assert.deepEqual(await here.missing({ [id]: n }), [id]);  // it may have got lost on the way
  for (const bad of [Buffer.from('x'), zlib.deflateSync(raw.subarray(0, 20)), zlib.deflateSync(Buffer.alloc(30))]) await here.saveFull(id, scan.n, bad.toString('base64'));
  await here.saveFull(id, '../x', file.toString('base64'));
  assert.equal(await here.file(id, 'full'), null);
  await here.saveFull(id, scan.n, file.toString('base64'));
  assert.deepEqual([(await one()).full, (await one()).coming, await here.missing({ [id]: n })], [scan, false, []]);
  assert.deepEqual(await here.file(id, 'full'), file);
  const shape = Buffer.alloc(16 + 9 + 4 * 2 + 4); shape.write('TBG2'); shape.writeUInt32LE(1, 4);  // one with a page of photos
  const packed = zlib.deflateSync(shape), jpeg = Buffer.from('ffd8ffd9', 'hex'), head = Buffer.alloc(16); head.write('TBS2'); head.writeUInt32LE(packed.length, 4); head.writeUInt32LE(1, 8); head.writeUInt32LE(4, 12);
  const photos = Buffer.concat([head, packed, jpeg]);
  for (const bad of [photos.subarray(0, -1), Buffer.concat([head, packed, Buffer.alloc(4)]), head]) await here.saveFull(id, scan.n, bad);
  assert.deepEqual(await here.file(id, 'full'), file);
  await here.saveFull(id, scan.n, photos);
  assert.deepEqual(await here.file(id, 'full'), photos);
  const part = (k, more) => here.piece({ full: id, n: scan.n, part: k, of: 3, file: photos.subarray(k * 20, k === 2 ? undefined : k * 20 + 20).toString('base64'), ...more });
  assert.deepEqual([part(0), part(1), part(2)], [null, null, photos]);
  assert.deepEqual([part(0), part(2), part(1), part(2)], [null, null, null, null]);  // one is missing
  assert.deepEqual([part(0), part(1, { n: 'abcdef02' }), part(2)], [null, null, null]);
  assert.equal(await here.save({ ...about, n: '4'.repeat(16) }, png, null), null);  // the map has grown, the scan is the same
  assert.deepEqual((await one()).full, scan);
  assert.equal(await here.save({ ...about, full: { ...scan, n: 'abcdef02' } }, png, null), id);  // a newer scan
  assert.equal(await here.save({ ...about, full: { ...scan, n: 'abcdef03' } }, png, null), id);
  assert.deepEqual([(await one()).full, (await one()).coming, 'had' in await one()], [scan, true, false]);  // until it is here, the old one
  assert.equal((await here.save({ ...about, full: { n: 'x' } }, png, null)), null);
  here.kept.delete(id);
});
test('the map of a whole place stays when runs go, shows what people named on them, and runs can be left out of it', async () => {
  const here = require('./environments'), png = Buffer.from('89504e470d0a1a0a00', 'hex').toString('base64');
  const [first, second, other] = ['20270201T000000Z-aaaaaaaa', '20270202T000000Z-bbbbbbbb', '20270203T000000Z-cccccccc'], whole = '20270201T000000Z-ffffaaaa';
  const about = (id, more) => ({ id, n: '5'.repeat(16), began: 5, saved: 9, cell: 0.05, size: [49, 51], origin: [-5, -10], area: 1, ...more });
  const maps = { [first]: [0, 0, 0], [second]: [2, 3, Math.PI / 2], '../x': [0, 0, 0], [other]: [1, 'x', 0] };
  await here.save(about(first), png, null); await here.save(about(second, { place: first }), png, null);
  const { things } = { things: { label: 'Desk', at: [1, 0, 0], size: [1, 1] } };
  await here.change(second, things);
  await here.save(about(whole, { place: first, maps, more: 2 }), png, null);
  const get = async (id) => (await here.list()).find((e) => e.id === id);
  let one = await get(whole);
  assert.deepEqual([Object.keys(one.maps), one.more, one.place, (await get(second)).place], [[first, second], 2, first, first]);
  const [[key, desk]] = Object.entries(one.edits);
  assert.deepEqual([desk.label, ...desk.at.map((v) => Math.round(v * 100))], ['Desk', 200, 400, 157]);
  await here.change(whole, { id: key, label: 'Big desk', at: [5, 5, 0], size: [2, 1] });
  assert.deepEqual([(await get(whole)).edits[key].label, (await get(second)).edits[key].label], ['Big desk', 'Desk']);
  await here.change(whole, { id: key, gone: true, at: [5, 5, 0], size: [2, 1] });
  assert.equal((await get(whole)).edits[key].gone, true);
  await here.change(whole, { restore: true });
  assert.equal((await get(whole)).edits[key].label, 'Desk');
  await here.rename(whole, 'Home');
  assert.deepEqual([(await get(first)).name, (await get(whole)).name], ['Home', 'Home']);
  await here.leave(second, { out: true });
  assert.deepEqual([(await get(second)).out, (await get(second)).name, await here.leftOut()], [true, 'Home', [second]]);
  await here.leave(second, { out: false });
  assert.deepEqual([(await get(second)).out, await here.leftOut()], [undefined, []]);
  for (let i = 0; i < 61; i += 1) await here.save(about(`202703${String(1 + (i % 28)).padStart(2, '0')}T0000${String(i).padStart(2, '0')}Z-dddddddd`), png, null);
  assert.deepEqual([Boolean(await get(first)), Boolean(await get(whole))], [false, true]);  // too many runs, but not their map
  for (const id of [...here.kept.keys()].filter((e) => e.endsWith('dddddddd'))) here.kept.delete(id);
  await here.save(about(second, { place: other.replace('0203', '0101') }), png, null);  // the robot found that it is part of another place
  assert.equal(await get(whole), undefined);
  for (const id of [...here.kept.keys()].filter((e) => e >= '202702')) here.kept.delete(id);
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
