// The connection to the robot. The robot opens it (services/website.py in the towbot repository), and the pages it is asked for,
// its logs, what it knows how to do and the commands of manual control all travel over it.
const { WebSocketServer } = require('ws');
const access = require('./access');
const environments = require('./environments');
const logs = require('./logs');
const memory = require('./memory');

const PING = 10000;
const PATIENCE = 25000;        // for the first word of an answer
const BACKLOG = 8 << 20;       // bytes waiting for a slow visitor
let robot = null;              // {socket, ip, since}
let driver = null;             // the browser that drives by hand
let last = 0;
const waiting = new Map();     // id -> the answer to a visitor
const FORGET = /^\/api\/lessons\/([0-9a-f]{12})\/forget$/;

const online = () => Boolean(robot);
const tell = (value) => robot && robot.socket.send(JSON.stringify(value));
const sameWifi = (req) => online() && access.sameNetwork(access.address(req), robot.ip);

// Somebody on the robot's Wi-Fi whose page says every few seconds that they are watching it. As long as one does, the chat can be used from elsewhere.
const WATCHING = 25000;
const watching = new Map();    // a page -> when it last said so
const supervised = () => online() && [...watching.values()].some((at) => at > Date.now() - WATCHING);
function supervise(page, on) {
  for (const [id, at] of watching) if (at <= Date.now() - WATCHING) watching.delete(id);
  if (on) watching.set(page, Date.now()); else watching.delete(page);
}
/** Tells the robot which runs people don't want in the whole map of a place. */
const sayLeftOut = () => environments.leftOut().then((ids) => tell({ left_out: ids })).catch((error) => console.error('[testing] environments:', error.message));
let mapping = null;            // the id of the map that the robot is making
let version = null;            // {commit, at} of the robot's software, the last that was heard

const HEADERS = (origins) => ({
  'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex',
  'X-Accel-Buffering': 'no',
  'Content-Security-Policy': "default-src 'self'; img-src 'self'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; "
    + `frame-ancestors ${[...origins].join(' ') || "'none'"}`,
});

/** Passes a request on to the robot and its answer back. */
function pass(req, res, path, origins) {
  if (!robot) return res.status(503).json({ error: 'Towbot is not connected to the website.' });
  const id = last = (last % 0xffffffff) + 1;
  const late = setTimeout(() => { finish(id); if (!res.headersSent) res.status(504).json({ error: 'No answer from Towbot.' }); }, PATIENCE);
  waiting.set(id, { res, late, origins, forgets: req.method === 'POST' && FORGET.exec(path)?.[1] });
  res.on('close', () => { if (waiting.has(id)) { finish(id); tell({ cancel: id }); } });
  tell({ id, path, accept: req.headers.accept, last: req.headers['last-event-id'], ...(req.method === 'POST' ? { body: req.body || {} } : {}) });
}

function finish(id) {
  clearTimeout(waiting.get(id)?.late);
  waiting.delete(id);
}

function lost(socket) {
  if (robot?.socket !== socket) return;
  robot = mapping = null;
  watching.clear();
  console.log('[testing] the robot is gone');
  for (const [id, { res }] of [...waiting]) {
    finish(id);
    if (res.headersSent) res.destroy(); else res.status(503).json({ error: 'The connection to Towbot was lost.' });
  }
  if (driver) end(driver, 'The connection to Towbot was lost.');
}

function hear(data, binary) {
  if (binary) {
    const id = data.readUInt32BE(0), one = waiting.get(id);
    if (!one) return;
    one.res.write(data.subarray(4));
    if (one.res.writableLength > BACKLOG) one.res.destroy();
    return;
  }
  const message = JSON.parse(data);
  if (message.id !== undefined) {
    const one = waiting.get(message.id);
    if (!one) return;
    if (message.end) {
      finish(message.id);
      one.res.end();
    } else {
      clearTimeout(one.late);
      if (one.forgets && message.status === 200) memory.forget(one.forgets).catch((error) => console.error('[testing] memory:', error.message));
      one.res.writeHead(message.status, { ...HEADERS(one.origins), 'Content-Type': message.type });
      one.res.flushHeaders();
    }
  } else if (message.beat) {
    if (driver?.readyState === 1) driver.send(JSON.stringify({ beat: message.beat }));
  } else if (message.manual === 'on') {
    driver?.send(JSON.stringify({ on: true }));
  } else if (message.manual === 'off') {
    if (driver) end(driver, message.why, false);
  } else if (message.reports) {
    logs.missing(message.reports).then((want) => want.length && tell({ want })).catch((error) => console.error('[testing] logs:', error.message));
  } else if (message.report) {
    logs.save(message.report, message.text).catch((error) => console.error('[testing] logs:', error.message));
  } else if (message.runs) {
    remember('runs', () => logs.saveRuns(message.runs));
  } else if (message.memory) {
    remember('memory', async () => {
      const want = await memory.save(message.memory);
      if (want.length) tell({ want_films: want });
    });
  } else if (message.rooms) {
    remember('rooms', () => memory.saveRooms(message.rooms));
  } else if (message.everywhere) {
    remember('everywhere', () => memory.saveEverywhere(message.everywhere));
  } else if (message.failures) {
    remember('failures', () => memory.saveFailures(message.failures));
  } else if (message.version) {
    const { commit, at } = message.version;
    version = /^[0-9a-f]{7,40}$/.test(String(commit)) && Number.isSafeInteger(at) ? { commit: String(commit).slice(0, 7), at } : null;
  } else if (message.environments) {
    mapping = environments.known(message.now) ? message.now : null;
    sayLeftOut();
    environments.missing(message.environments).then((want) => want.length && tell({ want_environments: want })).catch((error) => console.error('[testing] environments:', error.message));
  } else if (message.environment) {
    remember(`environment ${message.environment.id}`, async () => {
      const want = await environments.save(message.environment, message.map, message.scan);
      if (want) tell({ want_full: [want] });
    }, true);
  } else if (message.full) {
    remember(`full 3D scan ${message.full}`, () => environments.saveFull(message.full, message.n, message.file), true);
  } else if (message.film) {
    remember(message.film, () => memory.saveFilm(message.film, message.gif), true);  // the next list asks for it again
  }
}

const latest = new Map();
/** The robot sends a thing once, so it is written down again later if the database doesn't answer, unless something newer has come. */
async function remember(what, write, givesUp = false) {
  latest.set(what, write);
  for (let wait = 1000; latest.get(what) === write; wait *= 4) {
    try {
      await write();
      break;
    } catch (error) {
      console.error('[testing] memory:', error.message);
      if (givesUp && wait > 300000) break;
      await new Promise((done) => { setTimeout(done, Math.min(wait, 300000)).unref(); });
    }
  }
  if (latest.get(what) === write) latest.delete(what);
}

/** Ends the driving of this browser. */
function end(browser, why, tellRobot = true) {
  if (browser !== driver) return;
  driver = null;
  if (tellRobot) tell({ manual: 'end' });
  if (browser.readyState === 1) browser.send(JSON.stringify({ off: true, why: why || '' }));
  browser.close();
}

const halt = () => (driver ? end(driver, 'STOP was pressed.') : tell({ manual: 'end' }));

function drive(browser, req) {
  let begun = false;
  const refuse = (why) => { browser.send(JSON.stringify({ off: true, why })); browser.close(); };
  const slow = setTimeout(() => browser.close(), 5000);
  browser.on('error', () => {});
  browser.on('close', () => { clearTimeout(slow); end(browser); });
  browser.on('message', (data) => {
    let message;
    try { message = JSON.parse(data); } catch { return browser.close(); }
    if (begun) {
      const values = message.drive;
      if (browser === driver && Array.isArray(values) && values.length === 3 && values.every(Number.isFinite)) tell({ drive: values });
      return;
    }
    clearTimeout(slow);
    if (!access.read(message.page, 'page')) return refuse('Sign in again.');
    const unlocked = access.read(message.control, 'control');
    if (!sameWifi(req) && !unlocked) return refuse('Control is locked. Join the Wi-Fi of the robot, or enter the control password.');
    if (!robot) return refuse('Towbot is not connected to the website.');
    if (driver) return refuse('Somebody else is driving.');
    begun = true;
    driver = browser;
    if (!sameWifi(req)) {
      const over = setTimeout(() => end(browser, 'Control is locked again. Enter the control password.'), unlocked.until - Date.now());
      browser.on('close', () => clearTimeout(over));
    }
    console.log('[testing] manual control begins');
    tell({ manual: 'begin' });
  });
}

/** Adds the two WebSocket addresses to the web server. */
function attach(server, origins) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 8 << 20 });
  const browsers = new WebSocketServer({ noServer: true, maxPayload: 4096 });
  const alive = new WeakSet();
  server.on('upgrade', (req, socket, head) => {
    socket.on('error', () => {});
    const no = (status) => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\n\r\n`);
    if (req.url === '/robot-link') {
      if (!access.robotKey(req)) return no('401 Unauthorized');
      sockets.handleUpgrade(req, socket, head, (one) => {
        const before = robot;
        if (before) { lost(before.socket); before.socket.terminate(); }
        robot = { socket: one, ip: access.address(req), since: Date.now() };
        console.log('[testing] the robot is connected');
        alive.add(one);
        one.on('pong', () => alive.add(one));
        one.on('error', () => {});
        one.on('close', () => lost(one));
        one.on('message', (data, binary) => {
          try { hear(data, binary); } catch (error) { console.error('[testing] robot message:', error.message); }
        });
      });
    } else if (req.url === '/drive') {
      if (!origins.has(req.headers.origin)) return no('403 Forbidden');
      browsers.handleUpgrade(req, socket, head, (one) => drive(one, req));
    } else no('404 Not Found');
  });
  const beat = setInterval(() => {
    if (!robot) return;
    if (!alive.has(robot.socket)) return robot.socket.terminate();
    alive.delete(robot.socket);
    robot.socket.ping();
  }, PING);
  beat.unref();
}

module.exports = { attach, sayLeftOut, pass, halt, online, sameWifi, since: () => robot?.since ?? null, supervise, supervised, mapping: () => mapping, version: () => version, driving: () => Boolean(driver) };
