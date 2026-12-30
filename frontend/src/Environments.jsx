import { useEffect, useMemo, useRef, useState } from 'react';
import { API_URL, auth } from './Login';
import { cost, money, worthNote } from './prices';
import { Space, cloud, eye, floorAt, free, ground, model, pieces, robot, seenAt, standing, thingAt, tidy, unnamed } from './space';

const LINE = 'border-slate-200 dark:border-slate-800';
const CARD = `rounded-xl border ${LINE} bg-white dark:bg-slate-900 shadow-sm`;
const SOFT = 'text-slate-500 dark:text-slate-400';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const VIEWS = [['clean', 'Clean view'], ['flat', 'Raw map'], ['walls', '3D map'], ['scan', '3D scan']];
const BODY = { front: 0.229, rear: 0.229, half: 0.394 };  // metres from the LiDAR, as in the towbot repository
const LOW = 0.35;  // metres that walls stand high in the clean view, so as not to hide the objects
const FIELD = `rounded-lg border ${LINE} bg-white dark:bg-slate-950 px-3 py-2 text-base sm:text-sm ${FOCUS}`;
const MAIN = `rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 ${FOCUS}`;
const OTHER = `rounded-lg border ${LINE} hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-2 text-sm font-semibold disabled:opacity-40 ${FOCUS}`;
const COMMON = ['Couch', 'Coffee table', 'Dining table', 'Chair', 'Desk', 'Bed', 'Kitchen island', 'Cabinet', 'Shelf', 'TV', 'Plant', 'Lamp', 'Fridge', 'Rug', 'Stairs', 'Wall'];
const EDGE = 0.04;  // of the drawing, round the map

const files = new Map();  // address -> what was read. The state of the map is part of the address
export const forgetEnvironments = () => files.clear();
function get(one, what) {
  const key = `${one.id}/${what}?n=${one.n}`;
  if (!files.has(key)) {
    const file = fetch(`${API_URL}/testing/environments/${key}`, { headers: auth(), signal: AbortSignal.timeout(30000) })
      .then((reply) => { if (!reply.ok) throw new Error('This map can’t be loaded.'); return what === 'map' ? reply.blob().then(createImageBitmap) : reply.arrayBuffer().then(cloud); });
    files.set(key, file);
    file.catch(() => files.delete(key));
    if (files.size > 80) files.delete(files.keys().next().value);
  }
  return files.get(key);
}

function useFile(one, what, wanted = true) {
  const [found, setFound] = useState({});
  const key = `${one.id}/${what}/${one.n}`;
  useEffect(() => {
    let here = true;
    if (wanted) get(one, what).then((file) => here && setFound({ key, file }), (error) => here && setFound({ key, problem: error.message }));
    return () => { here = false; };
  }, [key, wanted]);  // eslint-disable-line react-hooks/exhaustive-deps
  return found.key === key ? found : {};
}

async function send(one, what, body) {
  const reply = await fetch(`${API_URL}/testing/environments/${one.id}/${what}`, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const value = await reply.json().catch(() => ({}));
  if (!reply.ok) throw new Error(value.error || 'That couldn’t be saved.');
  return value.environment;
}

const called = (one) => one.name || `Environment ${one.number}`;
/** What stands there, by Towbot and by the people here: {id, label, at, size, gone}. */
const objects = (one) => Object.entries({ ...Object.fromEntries((one.things || []).map((t) => [t.id, t])), ...one.edits }).map(([id, t]) => ({ ...t, id }));

const day = (seconds) => new Date(seconds * 1000).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' });
const time = (seconds) => new Date(seconds * 1000).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const span = ({ began, saved }) => `${time(began)} to ${day(began) === day(saved) ? '' : `${day(saved)}, `}${time(saved)}`;

/** The part of a map that holds something: [left, top, wide, high] in its pixels. */
function used(pixels, wide, high) {
  let [left, top, right, bottom] = [wide, high, 0, 0];
  for (let at = 3, i = 0; at < pixels.length; at += 4, i += 1) {
    if (pixels[at] < 128) continue;
    const x = i % wide, y = (i - x) / wide;
    left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1);
  }
  return right > left ? [left, top, right - left, bottom - top] : [0, 0, wide, high];
}

function pixelsOf(map) {
  const copy = document.createElement('canvas');
  [copy.width, copy.height] = [map.width, map.height];
  const pen = copy.getContext('2d', { willReadFrequently: true });
  pen.drawImage(map, 0, 0);
  return pen.getImageData(0, 0, map.width, map.height).data;
}

function Flat({ one, small }) {
  const canvas = useRef(null), { file: map, problem } = useFile(one, 'map');
  useEffect(() => {
    const { width, height } = canvas.current, pen = canvas.current.getContext('2d');
    pen.fillStyle = '#10151c';
    pen.fillRect(0, 0, width, height);
    if (!map) return;
    const [left, top, wide, high] = used(pixelsOf(map), map.width, map.height);
    const room = 1 - 2 * EDGE, scale = Math.min(width * room / wide, height * room / high), x = (width - wide * scale) / 2, y = (height - high * scale) / 2;
    pen.imageSmoothingEnabled = small;
    pen.drawImage(map, left, top, wide, high, x, y, wide * scale, high * scale);
    if (small) return;
    const metre = scale / one.cell;
    if (one.at) {
      pen.save();
      pen.translate(x + ((one.origin[1] - one.at[1]) / one.cell + map.width - left) * scale, y + ((one.origin[0] - one.at[0]) / one.cell + map.height - top) * scale);
      pen.rotate(-one.at[2]);
      pen.fillStyle = '#6ea0ff';
      pen.fillRect(-BODY.half * metre, -BODY.front * metre, 2 * BODY.half * metre, (BODY.front + BODY.rear) * metre);
      pen.restore();
    }
    pen.fillStyle = '#ffffffb0';
    pen.fillRect(24, height - 28, metre, 4);
    pen.font = '22px system-ui, sans-serif';
    pen.fillText('1 m', 24 + metre + 10, height - 20);
  }, [map, one, small]);
  return (
    <>
      <canvas ref={canvas} width={small ? 320 : 1200} height={small ? 208 : 900} className="block w-full h-auto" role={small ? undefined : 'img'} aria-hidden={small || undefined} aria-label={small ? undefined : 'The map from above'} />
      {problem && !small && <p role="alert" className={`px-5 py-3 text-sm ${SOFT}`}>{problem}</p>}
    </>
  );
}

function Solid({ one, view }) {
  const canvas = useRef(null), space = useRef(null), shown = useRef('');
  const [works, setWorks] = useState(true);
  const { file: map, problem } = useFile(one, 'map'), scan = useFile(one, 'scan', view === 'scan' && one.points > 0);
  useEffect(() => {
    space.current = new Space(canvas.current);
    shown.current = '';
    setWorks(space.current.works);
  }, []);
  useEffect(() => {
    if (!map) return;
    const pixels = pixelsOf(map), found = pieces(pixels, map.width, map.height, one), drawing = space.current;
    drawing.put('floor', ground(found));
    drawing.put('walls', view === 'walls' && standing(found));
    drawing.put('robot', one.at && robot(one.at, BODY));
    if (shown.current !== one.id) {  // another map: look at all of it
      const [left, top, wide, high] = used(pixels, map.width, map.height), { origin: [x, y], cell } = one;
      drawing.fit([[x + (map.height - top - high) * cell, y + (map.width - left - wide) * cell], [x + (map.height - top) * cell, y + (map.width - left) * cell]]);
      drawing.view.distance *= 0.8;
      shown.current = one.id;
    }
  }, [map, one, view]);
  useEffect(() => { space.current.putCloud(view === 'scan' ? scan.file || null : null); }, [scan.file, view]);
  const words = !works ? 'This browser can’t draw in 3D (WebGL is off or missing).' : problem || scan.problem
    || `${view === 'scan' && scan.file ? `${scan.file.count.toLocaleString('en')} points from the depth camera. ` : ''}Drag to turn, scroll or pinch to zoom, Shift and drag (or two fingers) to move.`;
  return (
    <>
      <canvas ref={canvas} tabIndex={0} role="img" aria-label="The map in 3D. The arrow keys turn it, plus and minus zoom." className={`block w-full aspect-square sm:aspect-[4/3] cursor-grab bg-[#10151c] ${FOCUS}`} />
      <p className={`px-4 sm:px-5 py-3 border-t ${LINE} text-xs ${SOFT}`}>{words}</p>
    </>
  );
}

const modelName = (id) => id.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase());
/** Seconds as people say them: 45 sec, 12 min, 1 h 5 min. */
export function lasting(seconds) {
  if (seconds < 60) return `${Math.round(seconds)} sec`;
  const minutes = Math.round(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
}

/** The chats while this map was made: how long each ran, and what Claude's work in it was worth. */
function Chats({ one }) {
  const all = cost(one.usage), runs = one.usage?.runs || [];
  if (!all) return null;
  const sum = (key) => runs.reduce((s, r) => s + (r[key] || 0), 0), whole = runs.reduce((s, r) => s + r.ended - r.began, 0), measured = runs.some((r) => r.working !== null);
  const tiles = [['Total chat time', runs.length ? lasting(whole) : '–'], ['Towbot working', measured ? lasting(sum('working')) : '–'], ['Of that, driving', measured ? lasting(sum('driving')) : '–'], ['Claude usage', `about ${money(all.dollars)}`]];
  return (
    <div className={`px-4 sm:px-5 py-4 border-t ${LINE} text-sm`}>
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {tiles.map(([name, value]) => <div key={name}><dt className={`text-xs ${SOFT}`}>{name}</dt><dd className="text-base font-semibold">{value}</dd></div>)}
      </dl>
      {runs.length > 0 && (
        <ul className={`mt-4 divide-y divide-slate-200 dark:divide-slate-800 border-t ${LINE}`} aria-label="Chats">
          {[...runs].reverse().map((r) => {
            const worth = cost(r);
            return (
              <li key={r.id} className="py-3 flex flex-wrap gap-x-4 gap-y-1">
                <span className="flex-1 min-w-48"><span className="block font-semibold">{r.title || 'Chat'}</span><span className={SOFT}>{day(r.began)}, {time(r.began)} to {time(r.ended)}</span></span>
                <span className="sm:text-right"><span className="block font-semibold">{lasting(r.ended - r.began)}{worth ? `, about ${money(worth.dollars)}` : ''}</span>
                  {r.working !== null && <span className={SOFT}>{lasting(r.working)} working, {lasting(r.driving || 0)} driving</span>}</span>
              </li>
            );
          })}
        </ul>
      )}
      <p className={`mt-3 text-xs ${SOFT}`}>{worthNote(runs)}</p>
      <details className="mt-3">
        <summary className={`cursor-pointer text-xs ${SOFT} ${FOCUS}`}>How this is counted</summary>
        <ul className={`mt-2 space-y-1 text-xs ${SOFT}`}>
          <li>Chat time runs from the first message to the last thing Towbot did, breaks included. Working leaves out the time it waited for you, stood stopped or slept.</li>
          {all.rows.map((r) => <li key={r.model}>{modelName(r.model)}: {r.dollars === null ? 'price not known' : money(r.dollars)}, {r.calls.toLocaleString('en')} {r.calls === 1 ? 'call' : 'calls'}, {r.tokens.toLocaleString('en', { notation: 'compact' })} tokens</li>)}
          <li>Claude usage is an estimate at Anthropic’s list prices for the API.{all.unknown ? ' Models without a known price are left out.' : ''}</li>
        </ul>
      </details>
    </div>
  );
}

/** Asks for the name of an environment that has none, or changes it. */
function Name({ one, names, onChange, onDone }) {
  const [name, setName] = useState(one.name), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    try { onChange(await send(one, 'name', { name })); onDone(); } catch (error) { setProblem(error.message); setBusy(false); }
  };
  return (
    <form onSubmit={save} className={`px-4 sm:px-5 py-4 border-b ${LINE} bg-blue-50 dark:bg-blue-950/40 flex flex-wrap items-center gap-2`}>
      <label htmlFor="environment-new-name" className="text-sm font-semibold mr-2">{one.name ? 'New name' : 'What is this place called?'}</label>
      <input id="environment-new-name" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} list="environment-names" autoComplete="off" placeholder="Home, first floor" className={`${FIELD} flex-1 min-w-48`} />
      <datalist id="environment-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
      <button type="submit" disabled={busy || (!name.trim() && !one.name)} className={MAIN}>Save</button>
      <button type="button" onClick={onDone} className={OTHER}>{one.name ? 'Cancel' : 'Not now'}</button>
      {problem && <p role="alert" className="w-full text-sm text-red-600 dark:text-red-400">{problem}</p>}
    </form>
  );
}

/** The rooms with straight walls, and in them the objects: those that have a name, and grey blocks for whatever else stands there. */
function Clean({ one, onChange }) {
  const canvas = useRef(null), names = useRef(null), space = useRef(null), shown = useRef(''), tapped = useRef(null), placed = useRef([]);
  const [works, setWorks] = useState(true), [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState('');
  const { file: map, problem } = useFile(one, 'map');
  const found = useMemo(() => map && tidy(pixelsOf(map), map.width, map.height, one), [map]);  // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = draft?.of === one.id ? draft : null, all = useMemo(() => objects(one), [one]);
  const named = [...all.filter((t) => !t.gone && t.id !== chosen?.id), ...(chosen?.at && (chosen.id || !chosen.block) ? [chosen] : [])];
  const blocks = found ? free(found.blocks, all) : [], hidden = all.filter((t) => t.gone).length;
  const pick = (value) => { setDraft(value && { ...value, of: one.id }); setTrouble(''); };

  placed.current = named;
  const label = () => {
    const { clientWidth, clientHeight } = canvas.current || {}, spots = names.current?.children;
    if (!clientWidth || spots.length !== placed.current.length) return;
    const matrix = eye(space.current.view, clientWidth / clientHeight);
    placed.current.forEach((t, i) => {
      const spot = seenAt(matrix, [t.at[0], t.at[1], 0.6]);
      spots[i].style.visibility = spot?.every((v) => v > 0.02 && v < 0.98) ? 'visible' : 'hidden';
      if (spot) [spots[i].style.left, spots[i].style.top] = spot.map((v) => `${(100 * v).toFixed(2)}%`);
    });
  };
  tapped.current = (across, down) => {
    const place = floorAt(space.current.view, across, down, canvas.current.clientWidth / canvas.current.clientHeight);
    if (!place || busy) return;
    if (chosen?.placing) return void pick({ ...chosen, placing: false, at: [...place, chosen.at?.[2] ?? found?.turn ?? 0] });
    const thing = thingAt(named, place), block = !thing && thingAt(blocks, place);
    pick(thing || (block ? { ...block, label: '', block } : null));
  };
  useEffect(() => {
    space.current = new Space(canvas.current, { tap: (...at) => tapped.current(...at), painted: label });
    shown.current = '';
    setWorks(space.current.works);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const drawing = space.current;
    drawing.put('floor', found && ground(found));
    drawing.put('walls', found && standing(found, LOW));
    if (!found?.floor.length || shown.current === one.id) return;
    const reach = (at) => [Math.min(...found.floor.map((p) => p[at])), Math.max(...found.floor.map((p) => p[at]))], [x, y] = [reach('x'), reach('y')];
    drawing.fit([[x[0], y[0]], [x[1], y[1]]]);
    Object.assign(drawing.view, { distance: drawing.view.distance * 0.88, tilt: 1.05, turn: found.turn > Math.PI / 4 ? found.turn - Math.PI / 2 : found.turn });  // the walls straight in the picture
    shown.current = one.id;
  }, [found, one.id]);
  useEffect(() => { space.current.put('robot', one.at && robot(one.at, BODY)); }, [one]);
  useEffect(() => {
    const solids = [...named.flatMap((t) => model(t, t === chosen)), ...blocks.flatMap((b) => unnamed(b, chosen?.block === b))];
    space.current.put('things', solids.length > 0 && solids);
    label();
  });

  const save = async (body) => {
    setBusy(true);
    try { onChange(await send(one, 'things', body)); pick(null); } catch (error) { setTrouble(error.message); }
    setBusy(false);
  };
  const { id, at, size } = chosen || {};
  const words = !works ? 'This browser can’t draw in 3D (WebGL is off or missing).' : problem
    || `${blocks.length ? `Grey blocks are things Towbot saw but can’t name. Tap one to name it. ` : ''}Drag to turn, scroll or pinch to zoom, Shift and drag (or two fingers) to move.`;
  return (
    <>
      <div className="relative overflow-hidden">
        <canvas ref={canvas} tabIndex={0} role="img" aria-label="The rooms and the objects in them. The arrow keys turn it, plus and minus zoom." className={`block w-full aspect-square sm:aspect-[4/3] ${chosen?.placing ? 'cursor-crosshair' : 'cursor-grab'} bg-[#10151c] ${FOCUS}`} />
        <div ref={names}>
          {named.map((t) => <button key={t.id || 'new'} type="button" onClick={() => pick(t)} className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-md px-1.5 py-0.5 text-xs font-semibold whitespace-nowrap ${FOCUS} ${t === chosen ? 'bg-amber-400 text-slate-950' : 'bg-slate-950/75 text-white hover:bg-slate-950'}`}>{t.label || 'New'}</button>)}
        </div>
      </div>
      {chosen && (
        <form onSubmit={(event) => { event.preventDefault(); save({ id, label: chosen.label, at, size }); }} className={`px-4 sm:px-5 py-4 border-t ${LINE} flex flex-wrap items-end gap-3`}>
          {chosen.placing ? <p className="text-sm mr-auto">Tap the place on the map where the middle of it is.</p> : (
            <>
              <label className="text-sm flex-1 min-w-40">What is this?
                <input value={chosen.label} onChange={(e) => pick({ ...chosen, label: e.target.value })} maxLength={40} list="common-objects" autoComplete="off" className={`${FIELD} block w-full mt-1`} />
              </label>
              <datalist id="common-objects">{COMMON.map((n) => <option key={n} value={n} />)}</datalist>
              {['Length', 'Width'].map((name, i) => (
                <label key={name} className="text-sm">{name}, m
                  <input type="number" min="0.1" max="10" step="0.05" required value={size[i] === '' ? '' : Math.round(size[i] * 100) / 100} onChange={(e) => pick({ ...chosen, block: null, size: size.map((v, k) => (k === i ? (e.target.value === '' ? '' : Number(e.target.value)) : v)) })} className={`${FIELD} block w-24 mt-1`} />
                </label>
              ))}
              <button type="button" onClick={() => pick({ ...chosen, block: null, at: [at[0], at[1], at[2] + Math.PI / 12] })} className={OTHER}>Turn</button>
              <button type="button" onClick={() => pick({ ...chosen, block: null, placing: true })} className={OTHER}>Move</button>
              <button type="submit" disabled={busy || !chosen.label.trim()} className={MAIN}>Save</button>
              {(id || chosen.block) && <button type="button" disabled={busy} onClick={() => save({ id, gone: true, label: chosen.label, at, size })} className={OTHER}>{id ? 'Remove' : 'Nothing there'}</button>}
            </>
          )}
          <button type="button" onClick={() => pick(null)} className={OTHER}>Cancel</button>
          {trouble && <p role="alert" className="w-full text-sm text-red-600 dark:text-red-400">{trouble}</p>}
        </form>
      )}
      <div className={`px-4 sm:px-5 py-3 border-t ${LINE} flex flex-wrap items-center gap-3`}>
        <p className={`text-xs ${SOFT} flex-1 min-w-48`}>{words}</p>
        {!chosen && hidden > 0 && <button type="button" disabled={busy} onClick={() => save({ restore: true })} className={OTHER}>Bring back {hidden} removed</button>}
        {!chosen && found && works && <button type="button" onClick={() => pick({ label: '', size: [0.6, 0.6], placing: true })} className={OTHER}>Add an object</button>}
      </div>
    </>
  );
}

/** The maps that Towbot has made, one for each time its mapping began. The robot sends them by itself. */
export default function Environments({ list, problem, onChange }) {
  const [id, setId] = useState(null), [view, setView] = useState('clean'), [later, setLater] = useState([]), [naming, setNaming] = useState(null);
  const one = list?.find((e) => e.id === id) || list?.[0], now = view === 'scan' && !one?.points ? 'walls' : view;
  const asks = one && (naming === one.id || (!one.name && !later.includes(one.id)));
  return (
    <div className="h-full overflow-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
        <p className={`text-sm ${SOFT}`}>One map for each run. Towbot begins a new one whenever it is switched on, and the old ones stay here.</p>
        {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
        {!list && !problem && <p className={`text-sm ${SOFT}`}>Loading…</p>}
        {list && !one && <p className={`${CARD} p-8 text-center text-sm ${SOFT}`}>No saved maps yet. Towbot sends its map here a few minutes after it has started to drive.</p>}
        {one && (
          <>
            <ul className="flex gap-3 overflow-x-auto -mx-1 px-1 py-1" aria-label="Saved maps">
              {list.map((e) => (
                <li key={e.id} className="flex-none">
                  <button type="button" aria-pressed={e === one} onClick={() => setId(e.id)}
                    className={`block w-40 rounded-xl overflow-hidden border text-left bg-white dark:bg-slate-900 shadow-sm ${FOCUS} ${e === one ? 'border-blue-600 ring-2 ring-blue-600' : `${LINE} hover:border-slate-400 dark:hover:border-slate-600`}`}>
                    <Flat one={e} small />
                    <span className="block px-3 pt-2 text-sm font-semibold truncate">{called(e)}</span>
                    <span className={`block px-3 pb-2 text-xs ${SOFT}`}>{day(e.began)}, {time(e.began)}</span>
                  </button>
                </li>
              ))}
            </ul>
            <section className={`${CARD} overflow-hidden`} aria-labelledby="environment-name">
              <div className={`px-4 sm:px-5 py-4 border-b ${LINE} flex flex-wrap items-center gap-3`}>
                <div className="mr-auto">
                  <h2 id="environment-name" className="text-lg font-semibold inline break-words">{called(one)}</h2>
                  {!asks && <button type="button" onClick={() => setNaming(one.id)} className={`ml-2 text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline ${FOCUS}`}>{one.name ? 'Rename' : 'Name it'}</button>}
                  <p className={`text-sm ${SOFT}`}>{day(one.began)}, {span(one)}, {Math.round(one.area)} m² of floor seen</p>
                </div>
                <div className="inline-flex flex-wrap rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1" role="group" aria-label="How to show it">
                  {VIEWS.map(([key, name]) => (
                    <button key={key} type="button" aria-pressed={now === key} disabled={key === 'scan' && !one.points} title={key === 'scan' && !one.points ? 'No 3D scan was made with this map' : undefined} onClick={() => setView(key)}
                      className={`rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${FOCUS} ${now === key ? 'bg-white dark:bg-slate-950 shadow-sm' : SOFT}`}>{name}</button>
                  ))}
                </div>
              </div>
              {asks && <Name key={one.id} one={one} names={[...new Set(list.map((e) => e.name).filter(Boolean))]} onChange={onChange} onDone={() => { setNaming(null); setLater((ids) => [...ids, one.id]); }} />}
              {now === 'clean' ? <Clean one={one} onChange={onChange} /> : now === 'flat' ? <Flat one={one} /> : <Solid one={one} view={now} />}
              <Chats one={one} />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
