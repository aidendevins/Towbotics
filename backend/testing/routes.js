// /api/testing/… for the page, and /robot/<token>/… for the robot's own pages inside it.
const express = require('express');
const access = require('./access');
const environments = require('./environments');
const logs = require('./logs');
const memory = require('./memory');
const robot = require('./robot');

const LOCKED = 'Control is locked. Join the Wi-Fi of the robot, or enter the control password on this page.';
const ALWAYS = /^\/api\/(disarm-all|session\/[\w-]+\/disarm)$/;  // stopping needs no permission
const saysStop = (req) => /^\/api\/chats\/[\w-]+\/message$/.test(req.path) && /^\s*(please )?stop( now)?[\s.!]*$/i.test(String(req.body?.text ?? ''));

const api = express.Router();
api.use(access.requirePage);
const unlocked = (req) => access.read(req.headers['x-control'], 'control');
const invited = (req) => access.read(req.headers['x-control'], 'remote');  // may use the chat from elsewhere while somebody supervises
const who = (req) => (access.PAGE.test(req.headers['x-page'] || '') ? req.headers['x-page'] : null);
/** Why this visitor may not do that, or null. `may` is {page, control, invited}: what the visitor has unlocked. `chat`: it is for the chat. */
function refusal(req, may, chat) {
  const boss = robot.commander();
  if (boss && boss !== may.page) return 'Another device has taken over Towbot. Only STOP works here, until you take it back at the top of this page.';
  if (robot.sameWifi(req) || may.control || (boss && may.invited) || (chat && may.invited && robot.supervised())) return null;
  return chat && may.invited ? 'Nobody is supervising Towbot now. Arm it on a laptop on its Wi-Fi and take over here, or ask somebody beside it to press “I’m supervising”.' : LOCKED;
}
/** STOP or Disarm beside the robot also ends that another device may take over. The one that has taken over can stop and go on. */
const stopped = (req, page) => robot.sameWifi(req) && !(page && robot.commander() === page) && robot.release();
const ARM = /^\/api\/chats\/[\w-]+\/arm$/;
const CHAT = /^\/api\/chats(\/[\w-]+\/[\w-]+)?$/;

api.get('/state', (req, res) => {
  const wifi = robot.sameWifi(req), control = unlocked(req), page = who(req);
  res.json({ online: robot.online(), since: robot.since(), driving: robot.driving(), wifi, control: !refusal(req, { page, control, invited: invited(req) }, false), handover: robot.handover(page), until: (control || invited(req))?.until ?? null, unlockable: access.canUnlock(),
    supervised: robot.supervised(), invited: Boolean(invited(req)), invitable: access.canUnlock('REMOTE_PASSWORD'), mapping: robot.mapping(), version: robot.version() });
});
api.post('/unlock', (req, res) => {
  const which = access.admit(req, res, 'CONTROL_PASSWORD', 'REMOTE_PASSWORD');
  if (which === 'CONTROL_PASSWORD') res.json({ control: access.sign({ kind: 'control' }, access.CONTROL_MINUTES) });
  else if (which) res.json({ control: access.sign({ kind: 'remote' }, access.PAGE_HOURS * 60) });
});
// "I'm supervising", which the page repeats every few seconds.
api.post('/supervise', (req, res) => {
  if (typeof req.body?.page !== 'string' || !access.PAGE.test(req.body.page)) return res.status(400).json({ error: 'Which page?' });
  if (req.body.on === true && !robot.online()) return res.status(503).json({ error: 'Towbot is not connected to the website.' });  // it may be back soon
  if (req.body.on === true && !robot.sameWifi(req)) return res.status(403).json({ error: 'Only somebody on Towbot’s Wi-Fi can supervise it.' });
  robot.supervise(req.body.page, req.body.on === true);
  res.json({ supervised: robot.supervised() });
});
// "Take over" on another device than the one that armed Towbot, "Take it back" on that one, "Give it back" on the other.
api.post('/take', (req, res) => {
  const page = who(req);
  if (!page) return res.status(400).json({ error: 'Which page?' });
  if (!robot.sameWifi(req) && !unlocked(req) && !invited(req)) return res.status(403).json({ error: LOCKED });
  if (!robot.take(page, req.body?.on === true)) return res.status(409).json({ error: 'The laptop that armed Towbot is no longer connected. Arm it there again.' });
  res.json({ handover: robot.handover(page) });
});
// The address of the robot's pages for this visitor. A frame can't send headers, so the permission is part of the address.
api.post('/frame', (req, res) => {
  res.json({ path: `/robot/${access.sign({ kind: 'frame', page: who(req), control: unlocked(req)?.until ?? 0, invited: invited(req)?.until ?? 0 }, access.PAGE_HOURS * 60)}/` });
});
// STOP of the Manual control tab: ends the driving, disarms every chat. Needs no permission to control.
api.post('/stop', (req, res) => {
  robot.halt();
  stopped(req, who(req));
  robot.pass({ method: 'POST', headers: {}, body: {} }, res, '/api/disarm-all', []);
});
// "Forget this" beside a lesson. It takes the way of the robot's own pages, with the same permission.
api.post('/lessons/:id/forget', (req, res) => {
  if (!memory.LESSON.test(req.params.id)) return res.status(404).json({ error: 'No such lesson' });
  const why = robot.online() && refusal(req, { page: who(req), control: unlocked(req), invited: invited(req) }, false);
  if (why) return res.status(403).json({ error: why });
  robot.pass({ method: 'POST', headers: {}, body: {} }, res, `/api/lessons/${req.params.id}/forget`, []);
});
api.get('/logs', async (req, res, next) => { try { res.json({ logs: await logs.list() }); } catch (error) { next(error); } });
api.get('/logs/:name', async (req, res, next) => {
  try {
    const text = await logs.one(req.params.name);
    if (text === null) res.status(404).json({ error: 'No such log' }); else res.json({ text });
  } catch (error) { next(error); }
});
api.get('/memory', async (req, res, next) => { try { res.json(await memory.read()); } catch (error) { next(error); } });
api.get('/memory/:sha', async (req, res, next) => {
  try {
    const gif = await memory.film(req.params.sha);
    if (!gif) return void res.status(404).json({ error: 'No such drawing' });
    res.set({ 'Content-Type': 'image/gif', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' }).send(gif);
  } catch (error) { next(error); }
});
api.get('/environments', async (req, res, next) => { try { res.json({ environments: await environments.list() }); } catch (error) { next(error); } });
// Names on a saved map, and runs that are left out of the map of a place. Nothing drives by them, so they need no permission to control the robot.
for (const [what, act] of [['name', (id, body) => environments.rename(id, body?.name)], ['things', environments.change], ['leave', environments.leave]]) {
  api.post(`/environments/:id/${what}`, async (req, res, next) => {
    try {
      const done = await act(req.params.id, req.body);
      if (what === 'leave') robot.sayLeftOut();
      const all = done && await environments.list();
      if (done) res.json({ environment: all.find((one) => one.id === req.params.id), environments: all }); else res.status(404).json({ error: 'No such map' });
    } catch (error) { if (error.status === 400) res.status(400).json({ error: error.message }); else next(error); }
  });
}
api.get('/environments/:id/:what', async (req, res, next) => {
  try {
    const file = await environments.file(req.params.id, req.params.what);
    if (!file) return void res.status(404).json({ error: 'No such map' });
    res.set({ 'Content-Type': req.params.what === 'map' ? 'image/png' : 'application/octet-stream', 'Cache-Control': 'private, no-cache', 'X-Content-Type-Options': 'nosniff' }).send(file);
  } catch (error) { next(error); }
});

function frame(origins) {
  const router = express.Router();
  router.use(express.json({ limit: '1mb' }));
  router.use('/:token', (req, res) => {
    const pass = access.read(req.params.token, 'frame');
    if (!pass) return res.status(401).json({ error: 'Signed out. Reload the page and sign in again.' });
    if (req.method === 'POST') {
      if (!req.is('application/json')) return res.status(415).json({ error: 'JSON only' });
      if (ALWAYS.test(req.path)) stopped(req, pass.page);
      else if (!saysStop(req)) {
        const why = refusal(req, { page: pass.page, control: pass.control > Date.now(), invited: pass.invited > Date.now() }, CHAT.test(req.path));
        if (why) return res.status(403).json({ error: why });
        if (pass.page && ARM.test(req.path) && robot.sameWifi(req)) return robot.pass(req, res, req.url, origins, () => robot.armed(pass.page));
      }
    } else if (req.method !== 'GET') return res.status(405).json({ error: 'Not allowed' });
    robot.pass(req, res, req.url, origins);
  });
  return router;
}

module.exports = { api, frame };
