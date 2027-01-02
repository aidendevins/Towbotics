import { useEffect, useMemo, useRef, useState } from 'react';
import { API_URL, auth } from './Login';
import Lessons from './Lessons';
import { cost, money, worthNote } from './prices';
import { Space, cloud, divide, eye, floorAt, free, ground, model, pieces, relief, robot, seenAt, shaped, standing, surface, thingAt, tidy, unnamed } from './space';

const LINE = 'border-slate-200 dark:border-slate-800';
const CARD = `rounded-xl border ${LINE} bg-white dark:bg-slate-900 shadow-sm`;
const SOFT = 'text-slate-500 dark:text-slate-400';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const VIEWS = [['clean', 'Clean view'], ['flat', 'Raw map'], ['walls', '3D map'], ['scan', 'Quick 3D scan'], ['full', 'Full 3D scan']];
const BODY = { front: 0.229, rear: 0.254, half: 0.394 };  // metres from the LiDAR, as in the towbot repository
const LOW = 0.35;  // metres that walls stand high in the clean view, so as not to hide the objects
const FIELD = `rounded-lg border ${LINE} bg-white dark:bg-slate-950 px-3 py-2 text-base sm:text-sm ${FOCUS}`;
const MAIN = `rounded-lg bg-blue-600 hover:bg-blue-700 px-3 py-2 text-sm font-semibold text-white disabled:opacity-40 ${FOCUS}`;
const OTHER = `rounded-lg border ${LINE} hover:bg-slate-100 dark:hover:bg-slate-800 px-3 py-2 text-sm font-semibold disabled:opacity-40 ${FOCUS}`;
const COMMON = ['Couch', 'Coffee table', 'Dining table', 'Chair', 'Desk', 'Bed', 'Kitchen island', 'Cabinet', 'Shelf', 'TV', 'Plant', 'Lamp', 'Fridge', 'Rug', 'Stairs', 'Wall'];
const EDGE = 0.04;  // of the drawing, round the map

/** What a note is about: its colour and its name. */
const MARKS = { floor: ['#d98e04', 'On the floor'], tight_spot: ['#e24c42', 'Tight spot'], landmark: ['#3a7cd6', 'Landmark'], user: ['#8a5cd6', 'You told it'] };
const FLOORS = [[0.16, 0.30, 0.46], [0.15, 0.36, 0.32], [0.35, 0.25, 0.45], [0.42, 0.31, 0.16], [0.42, 0.22, 0.28], [0.27, 0.36, 0.18], [0.14, 0.36, 0.42], [0.40, 0.24, 0.40]];  // of the rooms
const brighter = (colour) => colour.map((v) => Math.min(1, v * 1.45 + 0.08));
const inPage = (colour) => `rgb(${brighter(colour).map((v) => Math.round(v * 255)).join(' ')})`;

const files = new Map();  // address -> what was read. The state of the map is part of the address
export const forgetEnvironments = () => files.clear();
/** Changes when the file does. A full 3D scan is big and stays the same while the rest of the map changes. */
const state = (one, what) => (what === 'full' ? one.full?.n : one.n);
function get(one, what) {
  const key = `${one.id}/${what}?n=${state(one, what)}`;
  if (!files.has(key)) {
    if (what === 'full') for (const old of files.keys()) if (old.includes('/full?')) files.delete(old);  // one is enough for the memory of a phone
    const file = fetch(`${API_URL}/testing/environments/${key}`, { headers: auth(), signal: AbortSignal.timeout(what === 'full' ? 240000 : 60000) })
      .then((reply) => { if (!reply.ok) throw new Error('This map can’t be loaded.'); return what === 'map' ? reply.blob().then(createImageBitmap) : reply.arrayBuffer().then(what === 'full' ? surface : cloud); });
    files.set(key, file);
    file.catch(() => files.delete(key));
    if (files.size > 80) files.delete(files.keys().next().value);
  }
  return files.get(key);
}

function useFile(one, what, wanted = true) {
  const [found, setFound] = useState({});
  const key = `${one.id}/${what}/${state(one, what)}`;
  useEffect(() => {
    let here = true, again;
    const load = () => get(one, what).then((file) => here && setFound({ key, file }), (error) => {
      if (!here) return;
      setFound({ key, problem: error.message });
      again = setTimeout(load, 15000);
    });
    if (wanted) load();
    return () => { here = false; clearTimeout(again); };
  }, [key, wanted]);  // eslint-disable-line react-hooks/exhaustive-deps
  return found.key === key ? found : {};
}

async function send(one, what, body) {
  const reply = await fetch(`${API_URL}/testing/environments/${one.id}/${what}`, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });
  const value = await reply.json().catch(() => ({}));
  if (!reply.ok) throw new Error(value.error || 'That couldn’t be saved.');
  return value.environments;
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
  const { file: map, problem } = useFile(one, 'map'), quick = useFile(one, 'scan', view === 'scan' && one.points > 0), full = useFile(one, 'full', view === 'full' && Boolean(one.full));
  const scan = view === 'full' ? full : view === 'scan' ? quick : {};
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
  useEffect(() => { space.current.putCloud(scan.file || null); }, [scan.file, view]);
  const words = !works ? 'This browser can’t draw in 3D (WebGL is off or missing).' : problem || scan.problem
    || `${view === 'full' ? (scan.file ? `Taken ${day(one.full.at)}, ${time(one.full.at)}, from ${one.full.spots} ${one.full.spots === 1 ? 'stop' : 'stops'}. ` : 'Loading the scan… ') : scan.file ? `${scan.file.count.toLocaleString('en')} points from the depth camera. ` : ''}Drag to turn, scroll or pinch to zoom, Shift and drag (or two fingers) to move.`;
  return (
    <>
      <canvas ref={canvas} tabIndex={0} role="img" aria-label="The map in 3D. The arrow keys turn it, plus and minus zoom." className={`block w-full aspect-square sm:aspect-[4/3] cursor-grab bg-[#10151c] ${FOCUS}`} />
      <p className={`px-4 sm:px-5 py-3 border-t ${LINE} text-xs ${SOFT}`}>{words}</p>
    </>
  );
}

export const modelName = (id) => id.replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/^./, (c) => c.toUpperCase());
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
              <li key={`${r.id} ${r.began}`} className="py-3 flex flex-wrap gap-x-4 gap-y-1">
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

const Live = () => <span className="font-semibold text-emerald-700 dark:text-emerald-300">live now</span>;

/** The maps by place: [{runs: the newest first, whole: the one map that they are layered onto, or undefined, fullest: the one that shows most, usage: of all chats there}]. */
function gathered(list) {
  const places = new Map();
  for (const one of list || []) places.set(one.place, [...(places.get(one.place) || []), one]);
  return [...places.values()].map((maps) => {
    const runs = maps.filter((e) => !e.maps), whole = maps.filter((e) => e.maps).sort((a, b) => b.area - a.area)[0];
    const usages = runs.map((e) => e.usage).filter(Boolean), models = {};
    for (const [model, part] of usages.flatMap((u) => Object.entries(u.models))) {
      models[model] = Object.fromEntries(Object.entries(part).map(([key, v]) => [key, v + (models[model]?.[key] || 0)]));
    }
    return { runs, whole, fullest: whole || runs.reduce((a, b) => (b.area > a.area ? b : a)),
      usage: { chats: usages.reduce((n, u) => n + u.chats, 0), models, runs: usages.flatMap((u) => u.runs || []).sort((a, b) => a.began - b.began) } };
  });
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

const same = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();
/**
 * The rooms that Towbot knows, those on this map first: [{key, name, seen, notes, spots, colour}]. A room of the map that it has
 * forgotten since is left out, and one that got another name or was merged is found by its earlier names.
 */
function roomsOf(one, known) {
  const all = (known || []).map((room) => ({ ...room, key: room.id || room.name, spots: [] }));
  for (const there of one.rooms || []) {
    const room = all.find((r) => r.id === there.id) || all.find((r) => [r.name, ...(r.aliases || [])].some((name) => same(name, there.name)));
    if (room) room.spots.push(...there.spots);
    else if (!known) all.push({ key: there.id, name: there.name, notes: null, spots: [...there.spots] });  // the notes are still on their way
  }
  const here = all.filter((room) => room.spots.length).sort((a, b) => (a.key < b.key ? -1 : 1)).map((room, i) => ({ ...room, colour: FLOORS[i % FLOORS.length] }));
  return [...here, ...all.filter((room) => !room.spots.length)];
}

const upper = (words) => words.charAt(0).toUpperCase() + words.slice(1);
const many = (n, word) => `${n || 'No'} ${word}${n === 1 ? '' : 's'}`;
/** Skills are what people taught Towbot there (Lessons.jsx), notes what it noted itself. */
const count = (notes) => {
  const taught = notes?.filter((note) => note.lesson).length;
  return !notes ? '' : [taught && many(taught, 'skill'), (notes.length > taught || !taught) && many(notes.length - taught, 'note')].filter(Boolean).join(', ');
};

/** Beside the map: the rooms, or what Towbot was taught and noted in the one that was chosen. */
function RoomNotes({ rooms, room, areas, says, unknown, choose, box, forget }) {
  if (room) {
    const taught = room.notes?.filter((note) => note.lesson), notes = room.notes?.filter((note) => !note.lesson);
    return (
      <div ref={box} className="p-4 sm:p-5">
        <button type="button" onClick={() => choose(null)} className={`text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline ${FOCUS}`}>All rooms</button>
        <div aria-live="polite">
          <h3 className="mt-3 font-semibold text-lg break-words flex items-baseline gap-2">
            {room.colour && <span aria-hidden="true" className="w-3 h-3 flex-none rounded-sm" style={{ background: inPage(room.colour) }} />}<span className="min-w-0">{upper(room.name)}</span>
          </h3>
          <p className={`text-sm ${SOFT}`}>{[count(room.notes), room.seen && `last visit on ${day(room.seen)}`, !says && !areas.has(room.key) && 'not on this map'].filter(Boolean).join(', ')}</p>
          {taught && (
            <>
              <h4 className="mt-4 text-sm font-semibold">Skills for this room</h4>
              <p className={`mt-1 text-sm ${SOFT}`}>What people have taught Towbot here, so that it doesn’t have to ask again.</p>
              {taught.length ? <Lessons lessons={taught} forget={forget} /> : <p className={`mt-3 text-sm ${SOFT}`}>None yet. When Towbot gets stuck or asks something here, it keeps the answer.</p>}
              <h4 className={`mt-5 pt-4 border-t ${LINE} text-sm font-semibold`}>What Towbot noted</h4>
            </>
          )}
          {notes?.length > 0 && (
            <ul className="mt-3 space-y-4">
              {notes.map((note, n) => {
                const [colour, kind] = MARKS[note.kind] || MARKS.landmark;
                return (
                  <li key={n} className="flex gap-3 text-sm">
                    <span aria-hidden="true" className="mt-1 w-3.5 h-3.5 flex-none rounded" style={{ background: `${colour}47`, border: `2px ${note.sure ? 'solid' : 'dashed'} ${colour}` }} />
                    <div className="min-w-0">
                      <p className="font-semibold break-words">{note.label || upper(note.text)}</p>
                      {note.label && <p className="text-slate-700 dark:text-slate-300 break-words">{upper(note.text)}</p>}
                      <p className={`text-xs mt-0.5 ${SOFT}`}>{[kind, !note.sure && 'seen only once so far'].filter(Boolean).join(', ')}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {notes?.length === 0 && <p className={`mt-1 text-sm ${SOFT}`}>None yet. Towbot notes what changes how it drives here, such as a tight gap or a rug that its wheels slip on.</p>}
          {!notes && <p className={`mt-4 text-sm ${SOFT}`}>{unknown || 'Loading the notes…'}</p>}
        </div>
      </div>
    );
  }
  const list = (some) => (
    <ul className="-mx-2">
      {some.map((r) => (
        <li key={r.key}>
          <button type="button" onClick={() => choose(r.key)} className={`w-full flex items-baseline gap-2.5 rounded-lg px-2 py-2 text-left text-sm hover:bg-slate-100 dark:hover:bg-slate-800 ${FOCUS}`}>
            <span aria-hidden="true" className={`w-3 h-3 flex-none rounded-sm ${areas.has(r.key) ? '' : 'border border-slate-400 dark:border-slate-600'}`} style={areas.has(r.key) ? { background: inPage(r.colour) } : undefined} />
            <span className="font-medium min-w-0 break-words mr-auto">{upper(r.name)}</span><span className={`flex-none ${SOFT}`}>{count(r.notes)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
  const here = rooms.filter((r) => areas.has(r.key)), elsewhere = rooms.filter((r) => !areas.has(r.key));
  return (
    <div ref={box} className="p-4 sm:p-5">
      <h3 className="font-semibold">Rooms</h3>
      {here.length > 0 && <><p className={`mb-2 text-sm ${SOFT}`}>Click a room to see what Towbot has learned there.</p>{list(here)}</>}
      {!here.length && <p className={`mt-1 text-sm ${SOFT}`}>{says || 'Towbot recognised none of its rooms on this map.'}</p>}
      {elsewhere.length > 0 && <><h4 className={`mt-4 mb-1 text-sm font-semibold ${SOFT}`}>{says ? 'All rooms' : 'Not on this map'}</h4>{list(elsewhere)}</>}
    </div>
  );
}

/** The rooms with straight walls, and in them the objects: those that have a name, and grey blocks for whatever else stands there. */
function Clean({ one, known, unknown, forget, onChange }) {
  const canvas = useRef(null), names = useRef(null), space = useRef(null), shown = useRef(''), tapped = useRef(null), placed = useRef([]), side = useRef(null);
  const [roomKey, setRoomKey] = useState(null);
  const [works, setWorks] = useState(true), [draft, setDraft] = useState(null), [busy, setBusy] = useState(false), [trouble, setTrouble] = useState('');
  const { file: map, problem } = useFile(one, 'map');
  const found = useMemo(() => map && tidy(pixelsOf(map), map.width, map.height, one), [map]);  // eslint-disable-line react-hooks/exhaustive-deps
  const chosen = draft?.of === one.id ? draft : null, all = useMemo(() => objects(one), [one]);
  const named = [...all.filter((t) => !t.gone && t.id !== chosen?.id), ...(chosen?.at && (chosen.id || !chosen.block) ? [chosen] : [])];
  const blocks = found ? free(found.blocks, all) : [], hidden = all.filter((t) => t.gone).length;
  // The quick 3D scan says how high things are and what colour they have
  const { file: points } = useFile(one, 'scan', one.points > 0), depth = useMemo(() => points && relief(points), [points]), shapes = useRef({});
  const shapeOf = (t) => {
    if (!depth || !t.size.every((v) => v > 0)) return null;
    if (shapes.current.of !== depth) shapes.current = { of: depth, kept: new Map() };
    const key = JSON.stringify([t.at, t.size]), { kept } = shapes.current;
    if (!kept.has(key)) kept.set(key, shaped(t, depth));
    return kept.get(key);
  };
  const pick = (value) => { setDraft(value && { ...value, of: one.id }); setTrouble(''); };
  const rooms = useMemo(() => roomsOf(one, known), [one, known]), where = JSON.stringify(rooms.filter((r) => r.spots.length).map((r) => [r.key, r.spots]));
  const parts = useMemo(() => divide(found || {}, JSON.parse(where).map(([id, spots]) => ({ id, spots }))), [found, where]);  // both lists are read again and again, and seldom change
  const areas = useMemo(() => new Map(parts.areas.map((area) => [area.id, area])), [parts]), room = rooms.find((r) => r.key === roomKey) || null;
  const signs = rooms.filter((r) => areas.has(r.key));
  // Why the list says nothing about this map, or null
  const says = !known && !rooms.length ? unknown || 'Loading the rooms…' : !rooms.length ? 'Towbot knows no rooms yet. It names each new room that it drives into.'
    : !found ? problem ? 'The map could not be loaded.' : 'Loading the map…' : !Array.isArray(one.rooms) ? 'Towbot has not looked for its rooms on this map.' : null;
  const choose = (key) => {
    setRoomKey(key);
    if (key && !matchMedia('(min-width: 1024px)').matches) requestAnimationFrame(() => side.current?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }));  // there it is below the map
  };

  placed.current = [...signs.map((r) => [...areas.get(r.key).middle, 0]), ...named.map((t) => [t.at[0], t.at[1], 0.6])];
  const label = () => {
    const { clientWidth, clientHeight } = canvas.current || {}, spots = names.current?.children;
    if (!clientWidth || spots.length !== placed.current.length) return;
    const matrix = eye(space.current.view, clientWidth / clientHeight);
    placed.current.forEach((at, i) => {
      const spot = seenAt(matrix, at);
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
    if (!thing && !block) choose(parts.at(place));
  };
  useEffect(() => {
    space.current = new Space(canvas.current, { tap: (...at) => tapped.current(...at), painted: label });
    shown.current = '';
    setWorks(space.current.works);
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const drawing = space.current;
    drawing.put('walls', found && standing(found, LOW));
    if (!found?.floor.length || shown.current === one.id) return;
    const reach = (at) => [Math.min(...found.floor.map((p) => p[at])), Math.max(...found.floor.map((p) => p[at]))], [x, y] = [reach('x'), reach('y')];
    drawing.fit([[x[0], y[0]], [x[1], y[1]]]);
    Object.assign(drawing.view, { distance: drawing.view.distance * 0.88, tilt: 1.05, turn: found.turn > Math.PI / 4 ? found.turn - Math.PI / 2 : found.turn });  // the walls straight in the picture
    shown.current = one.id;
  }, [found, one.id]);
  useEffect(() => { space.current.put('robot', one.at && robot(one.at, BODY)); }, [one]);
  const colours = JSON.stringify(signs.map((r) => [r.key, r.key === roomKey ? brighter(r.colour) : r.colour]));
  useEffect(() => {
    const out = ground({ floor: parts.rest });
    for (const [key, colour] of JSON.parse(colours)) ground(areas.get(key), colour, out);
    space.current.put('floor', out.length > 0 && out);
  }, [parts, areas, colours]);
  useEffect(() => {
    const solids = [...named.flatMap((t) => model(t, t === chosen, shapeOf(t))), ...blocks.flatMap((b) => unnamed(b, chosen?.block === b, shapeOf(b)))];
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
    || `${signs.length > 1 ? 'Where two rooms are open to each other, the border is a guess. ' : ''}${blocks.length ? `${depth ? 'Blocks without a name' : 'Grey blocks'} are things Towbot saw but can’t name. Tap one to name it. ` : ''}Drag to turn, scroll or pinch to zoom, Shift and drag (or two fingers) to move.`;
  return (
    <div className="grid lg:grid-cols-[minmax(0,1fr)_20rem]">
     <div className="min-w-0">
      <div className="relative overflow-hidden">
        <canvas ref={canvas} tabIndex={0} role="img" aria-label="The rooms and the objects in them. The arrow keys turn it, plus and minus zoom." className={`block w-full aspect-square sm:aspect-[4/3] ${chosen?.placing ? 'cursor-crosshair' : 'cursor-grab'} bg-[#10151c] ${FOCUS}`} />
        <div ref={names}>
          {signs.map((r) => (
            <button key={r.key} type="button" aria-pressed={r === room} onClick={() => choose(r === room ? null : r.key)}
              className={`absolute z-10 -translate-x-1/2 -translate-y-1/2 rounded-full px-3 py-1 text-sm font-semibold whitespace-nowrap shadow ${FOCUS} ${r === room ? 'bg-blue-600 text-white' : 'bg-white text-slate-900 hover:bg-blue-50'}`}>
              {upper(r.name)}{r.notes?.length > 0 && <span className={`ml-1.5 font-normal ${r === room ? 'text-blue-100' : 'text-slate-500'}`} aria-label={count(r.notes)}>{r.notes.length}</span>}
            </button>
          ))}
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
     </div>
     <div className={`min-w-0 border-t lg:border-t-0 lg:border-l ${LINE} lg:relative`}>
      <div className="lg:absolute lg:inset-0 lg:overflow-auto"><RoomNotes rooms={rooms} room={room} areas={areas} says={says} unknown={unknown} choose={choose} box={side} forget={forget} /></div>
     </div>
    </div>
  );
}

/** The single runs of a place. They are history: what they saw is in the map of the place, unless one is left out because it went wrong. */
function Runs({ place, one, live, choose, onChange }) {
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState('');
  const { whole, runs } = place, single = whole && !one.maps, inside = runs.filter((e) => !e.out);
  const leave = async (out) => {
    setBusy(true); setProblem('');
    try { onChange(await send(one, 'leave', { out })); } catch (error) { setProblem(error.message); }
    setBusy(false);
  };
  const pill = (chosen) => `rounded-full border px-3 py-1 ${FOCUS} ${chosen ? 'border-blue-600 text-blue-700 dark:text-blue-300 font-semibold' : `${LINE} hover:bg-slate-100 dark:hover:bg-slate-800`}`;
  const note = (e) => (e.out ? 'left out' : !(e.id in whole.maps) ? 'not on the map yet' : '');
  return (
    <div className={`px-4 sm:px-5 py-3 border-b ${LINE} text-sm`}>
      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Maps of this place">
        {whole ? <button type="button" aria-pressed={one === whole} onClick={() => { choose(whole.id); setOpen(false); }} className={pill(one === whole)}>All runs together</button> : <span className={`mr-1 ${SOFT}`}>{runs.length} maps of this place:</span>}
        {whole && !open && !single && <button type="button" onClick={() => setOpen(true)} className={`px-2 py-1 font-semibold text-blue-600 dark:text-blue-400 hover:underline ${FOCUS}`}>Show {runs.length === 1 ? 'the single run' : `the ${runs.length} single runs`}</button>}
        {(!whole || open || single) && runs.map((e) => (
          <button key={e.id} type="button" aria-pressed={e === one} onClick={() => choose(e.id)} className={pill(e === one)}>
            {day(e.began)}, {time(e.began)}{live(e) && <>, <Live /></>}{e === place.fullest && ', most complete'}{e.full && ', full 3D scan'}{whole && note(e) && <span className={SOFT}>, {note(e)}</span>}
          </button>
        ))}
      </div>
      {single && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <p className={`text-xs ${SOFT} flex-1 min-w-48`}>{one.out ? 'This run is left out of the map of this place.' : one.id in whole.maps ? 'What Towbot saw in this run is in the map of this place. If this run looks wrong, leave it out.' : 'This run is not in the map of this place: it is waiting for Towbot, or its walls didn’t fit clearly.'} Towbot redoes the map a few minutes after a change, or when it is on again.</p>
          {(one.out || one.id in whole.maps) && <button type="button" disabled={busy || (!one.out && inside.length + whole.more < 2)} onClick={() => leave(!one.out)} className={OTHER}>{one.out ? 'Put it back' : 'Leave this run out'}</button>}
          {problem && <p role="alert" className="w-full text-red-600 dark:text-red-400">{problem}</p>}
        </div>
      )}
    </div>
  );
}

/** The maps that Towbot has made: one for each place, and behind it one for each time its mapping began. The robot sends them by itself. */
export default function Environments({ list, mapping, rooms, forget, roomsProblem, problem, onChange }) {
  const [id, setId] = useState(null), [view, setView] = useState('clean'), [later, setLater] = useState([]), [naming, setNaming] = useState(null);
  const places = useMemo(() => gathered(list), [list]);
  const place = places.find((p) => p.whole?.id === id || p.runs.some((e) => e.id === id)) || places.find((p) => p.runs.some((e) => e.id === mapping)) || places[0];
  const one = place?.runs.find((e) => e.id === id) || place?.fullest, live = (e) => e.id === mapping || Boolean(e.maps && mapping in e.maps), now = (view === 'scan' && !one?.points) || (view === 'full' && !one?.full) ? 'walls' : view;
  const scanned = place?.whole?.full ? place.whole : place?.runs.filter((e) => e.full).sort((a, b) => b.full.at - a.full.at)[0], coming = [place?.whole, ...(place?.runs || [])].some((e) => e?.coming);
  const without = { scan: one && !one.points && 'No 3D scan was made with this map', full: !scanned && (coming ? 'The full 3D scan is on its way from Towbot' : 'Ask Towbot in the chat: “Do a full 3D scan”') };
  const layered = one?.maps ? Object.keys(one.maps).length + one.more : 0;
  const asks = one && (naming === one.place || (!one.name && !later.includes(one.place)));
  return (
    <div className="h-full overflow-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-5">
        <p className={`text-sm ${SOFT}`}>One map for each place. When Towbot is switched on somewhere it knows, what it sees is added to that map, once it has seen enough of the same walls.</p>
        {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
        {!list && !problem && <p className={`text-sm ${SOFT}`}>Loading…</p>}
        {list && !one && <p className={`${CARD} p-8 text-center text-sm ${SOFT}`}>No saved maps yet. Towbot sends its map here a few minutes after it has started to drive.</p>}
        {one && (
          <>
            <ul className="flex gap-3 overflow-x-auto -mx-1 px-1 py-1" aria-label="Saved maps">
              {places.map((p) => (
                <li key={p.fullest.place} className="flex-none">
                  <button type="button" aria-pressed={p === place} onClick={() => setId(p.fullest.id)}
                    className={`block w-40 rounded-xl overflow-hidden border text-left bg-white dark:bg-slate-900 shadow-sm ${FOCUS} ${p === place ? 'border-blue-600 ring-2 ring-blue-600' : `${LINE} hover:border-slate-400 dark:hover:border-slate-600`}`}>
                    <Flat one={p.fullest} small />
                    <span className="block px-3 pt-2 text-sm font-semibold truncate">{called(p.fullest)}</span>
                    <span className={`block px-3 pb-2 text-xs ${SOFT}`}>{p.runs.some(live) ? <Live /> : `${day((p.runs[0] || p.whole).began)}, ${time((p.runs[0] || p.whole).began)}`}{p.runs.length > 1 && `, ${p.runs.length} runs`}</span>
                  </button>
                </li>
              ))}
            </ul>
            <section className={`${CARD} overflow-hidden`} aria-labelledby="environment-name">
              <div className={`px-4 sm:px-5 py-4 border-b ${LINE} flex flex-wrap items-center gap-3`}>
                <div className="mr-auto">
                  <h2 id="environment-name" className="text-lg font-semibold inline break-words">{called(one)}</h2>
                  {!asks && <button type="button" onClick={() => setNaming(one.place)} className={`ml-2 text-sm font-semibold text-blue-600 dark:text-blue-400 hover:underline ${FOCUS}`}>{one.name ? 'Rename' : 'Name it'}</button>}
                  <p className={`text-sm ${SOFT}`}>{one.maps ? `From ${layered} ${layered === 1 ? 'run' : 'runs'}, last updated ${day(one.saved)}, ${time(one.saved)}` : `One run: ${day(one.began)}, ${span(one)}`}, {Math.round(one.area)} m² of floor seen{live(one) && <>, <Live /></>}</p>
                </div>
                <div className="inline-flex flex-wrap rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1" role="group" aria-label="How to show it">
                  {VIEWS.map(([key, name]) => (
                    <button key={key} type="button" aria-pressed={now === key} disabled={Boolean(without[key])} title={without[key] || undefined} onClick={() => { if (key === 'full' && !one.full) setId(scanned.id); setView(key); }}
                      className={`rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${FOCUS} ${now === key ? 'bg-white dark:bg-slate-950 shadow-sm' : SOFT}`}>{name}</button>
                  ))}
                </div>
              </div>
              {!scanned && <p className={`px-4 sm:px-5 py-2 border-b ${LINE} text-xs ${SOFT}`}>{without.full}{coming ? '.' : ' to get a detailed model of this place.'}</p>}
              {place.runs.length > (place.whole ? 0 : 1) && <Runs key={`runs ${one.place}`} place={place} one={one} live={live} choose={setId} onChange={onChange} />}
              {asks && <Name key={`name ${one.place}`} one={one} names={[...new Set(list.map((e) => e.name).filter(Boolean))]} onChange={onChange} onDone={() => { setNaming(null); setLater((ids) => [...ids, one.place]); }} />}
              {now === 'clean' ? <Clean one={one} known={rooms} unknown={roomsProblem && `The rooms could not be loaded. ${roomsProblem}`} forget={forget} onChange={onChange} /> : now === 'flat' ? <Flat one={one} /> : <Solid one={one} view={now} />}
              <Chats one={place} />
            </section>
          </>
        )}
      </div>
    </div>
  );
}
