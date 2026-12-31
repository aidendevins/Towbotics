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

api.get('/state', (req, res) => {
  const wifi = robot.sameWifi(req), control = unlocked(req);
  res.json({ online: robot.online(), since: robot.since(), driving: robot.driving(), wifi, control: wifi || Boolean(control), until: control?.until ?? null, unlockable: access.canUnlock() });
});
api.post('/unlock', (req, res) => {
  if (access.admit(req, res, 'CONTROL_PASSWORD')) res.json({ control: access.sign({ kind: 'control' }, access.CONTROL_MINUTES) });
});
// The address of the robot's pages for this visitor. A frame can't send headers, so the permission is part of the address.
api.post('/frame', (req, res) => {
  res.json({ path: `/robot/${access.sign({ kind: 'frame', control: unlocked(req)?.until ?? 0 }, access.PAGE_HOURS * 60)}/` });
});
// STOP of the Manual control tab: ends the driving, disarms every chat. Needs no permission to control.
api.post('/stop', (req, res) => {
  robot.halt();
  robot.pass({ method: 'POST', headers: {}, body: {} }, res, '/api/disarm-all', []);
});
// "Forget this" beside a lesson. It takes the way of the robot's own pages, with the same permission.
api.post('/lessons/:id/forget', (req, res) => {
  if (!memory.LESSON.test(req.params.id)) return res.status(404).json({ error: 'No such lesson' });
  if (robot.online() && !robot.sameWifi(req) && !unlocked(req)) return res.status(403).json({ error: LOCKED });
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
// Names on a saved map. The robot doesn't get them, so they need no permission to control it.
for (const [what, act] of [['name', (id, body) => environments.rename(id, body?.name)], ['things', environments.change]]) {
  api.post(`/environments/:id/${what}`, async (req, res, next) => {
    try {
      const one = await act(req.params.id, req.body);
      if (one) res.json({ environment: one }); else res.status(404).json({ error: 'No such map' });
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
      if (!ALWAYS.test(req.path) && !saysStop(req) && !robot.sameWifi(req) && !(pass.control > Date.now())) return res.status(403).json({ error: LOCKED });
    } else if (req.method !== 'GET') return res.status(405).json({ error: 'Not allowed' });
    robot.pass(req, res, req.url, origins);
  });
  return router;
}

module.exports = { api, frame };
