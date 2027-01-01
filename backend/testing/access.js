// Who may do what on /admin and /testing. Variables of the server, all optional:
//   ADMIN_PASSWORD    opens /admin and /testing (which show everything). Without it: BUILT_IN below
//   CONTROL_PASSWORD  lets somebody who isn't on the robot's Wi-Fi control it
//   REMOTE_PASSWORD   lets somebody who isn't on the robot's Wi-Fi use the chat, only while somebody on it supervises. Without it: BUILT_IN below
//   ROBOT_KEY         proves that the robot is the robot. Without it: its fingerprint in robot-key.json, which is no secret
const crypto = require('crypto');
const net = require('net');
const fingerprint = require('./robot-key.json');

const PAGE_HOURS = 12;
const PAGE = /^[\w-]{8,60}$/;  // the name that an open page gave itself. Only that page and this server know it
const CONTROL_MINUTES = 60;
// The owner wants a short page password for now (2026-12-27). It only shows things; the one that moves the robot stays long.
// Anybody who can read this code knows it. To change it, set ADMIN_PASSWORD on the server; that needs no new code.
// The one for the chat is his too (2026-12-30). What protects the robot there is the person beside it: see supervised() in robot.js.
const BUILT_IN = { ADMIN_PASSWORD: '0612', REMOTE_PASSWORD: '1659' };
const SHORTEST = { ADMIN_PASSWORD: 4, REMOTE_PASSWORD: 4, CONTROL_PASSWORD: 10 };
const WINDOW = 15 * 60 * 1000;
const TRIES = 5;          // wrong passwords from one address in WINDOW
const TRIES_ALL = 60;     // from everybody together

const password = (name) => {
  const value = process.env[name] || (BUILT_IN[name] || '');
  if (name !== 'ADMIN_PASSWORD' && value === (process.env.ADMIN_PASSWORD || BUILT_IN.ADMIN_PASSWORD)) return null;  // then it would protect nothing
  return value.length >= SHORTEST[name] ? value : null;  // a short one counts as none, so nobody gets in with it
};
const digest = (text) => crypto.createHash('sha256').update(String(text)).digest();
const equal = (a, b) => crypto.timingSafeEqual(digest(a), digest(b));

// Changing a password signs everybody out. Without ROBOT_KEY a restart does too.
const spare = crypto.randomBytes(32).toString('hex');
const secret = () => digest(['towbotic', process.env.ADMIN_PASSWORD, process.env.CONTROL_PASSWORD, process.env.REMOTE_PASSWORD, process.env.ROBOT_KEY || spare].join('\n'));
const seal = (text) => crypto.createHmac('sha256', secret()).update(text).digest('base64url');

function sign(value, minutes) {
  const text = Buffer.from(JSON.stringify({ ...value, until: Date.now() + minutes * 60000 })).toString('base64url');
  return `${text}.${seal(text)}`;
}

/** What was signed, or null when it is false, too old or of another kind. */
function read(token, kind) {
  const [text, mark, more] = String(token || '').split('.');
  if (!text || !mark || more !== undefined || !equal(mark, seal(text))) return null;
  try {
    const value = JSON.parse(Buffer.from(text, 'base64url').toString());
    return value.kind === kind && value.until > Date.now() ? value : null;
  } catch {
    return null;
  }
}

/** The visitor's public address, or null when it isn't known for sure. On Railway its edge writes X-Real-IP and drops a forged one. */
function address(req) {
  const railway = Boolean(process.env.RAILWAY_ENVIRONMENT || process.env.RAILWAY_ENVIRONMENT_NAME);
  const text = String((railway ? req.headers['x-real-ip'] : req.socket.remoteAddress) || '').trim().replace(/^::ffff:/i, '');
  if (!net.isIP(text)) return null;
  // An address from inside the hosting network says nothing about the visitor.
  if (railway && /^(10\.|127\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|::1$|f[cde])/i.test(text)) return null;
  return text;
}

function network(ip) {
  if (!ip) return null;
  if (net.isIPv4(ip)) return ip;
  const [head, tail] = ip.split('::');  // IPv6: a home is a /64, each device in it has its own address
  const left = head ? head.split(':') : [], right = tail ? tail.split(':') : [];
  const all = tail === undefined ? left : [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill('0'), ...right];
  return all.slice(0, 4).map((part) => parseInt(part || '0', 16).toString(16)).join(':');
}

const sameNetwork = (a, b) => Boolean(a && b) && network(a) === network(b);

const wrong = new Map();  // address -> times of wrong passwords
function recent(key) {
  const times = (wrong.get(key) || []).filter((at) => at > Date.now() - WINDOW);
  if (times.length) wrong.set(key, times); else wrong.delete(key);
  return times;
}

/** Checks a password, which may be any of these. Returns the name of the one that it is, or answers the request when it is wrong. */
function admit(req, res, name, ...others) {
  const right = [name, ...others].filter(password), from = address(req) || 'unknown';
  if (!right.length) {
    res.status(503).json({ error: `${name} is not set on the server, is shorter than ${SHORTEST[name]} characters, or is the same as the other password.` });
    return false;
  }
  if (recent(from).length >= TRIES || recent('*').length >= TRIES_ALL) {
    res.status(429).json({ error: 'Too many wrong passwords. Try again in 15 minutes.' });
    return false;
  }
  const given = right.find((one) => equal(req.body?.password || '', password(one)));
  if (given) {
    wrong.delete(from);
    return given;
  }
  for (const key of [from, '*']) wrong.set(key, [...recent(key), Date.now()]);
  res.status(401).json({ error: 'Incorrect password' });
  return false;
}

const canUnlock = (name = 'CONTROL_PASSWORD') => Boolean(password(name));

const bearer = (req) => (req.headers.authorization || '').replace(/^Bearer /, '');
const signedIn = (req) => read(bearer(req), 'page');
function requirePage(req, res, next) {
  if (signedIn(req)) return next();
  res.status(401).json({ error: 'Unauthorized' });
}

function robotKey(req) {
  const right = process.env.ROBOT_KEY || '', given = bearer(req);
  if (given.length < 32) return false;
  if (right) return right.length >= 32 && equal(given, right);
  const print = Buffer.from(fingerprint.sha256, 'hex');
  return print.length === 32 && crypto.timingSafeEqual(digest(given), print);
}

module.exports = { PAGE, PAGE_HOURS, CONTROL_MINUTES, sign, read, address, sameNetwork, admit, canUnlock, requirePage, robotKey, forget: () => wrong.clear() };
