import { useEffect, useRef, useState } from 'react';
import { API_URL, auth } from './Login';
import { Space, cloud, ground, pieces, robot, standing } from './space';

const LINE = 'border-slate-200 dark:border-slate-800';
const CARD = `rounded-xl border ${LINE} bg-white dark:bg-slate-900 shadow-sm`;
const SOFT = 'text-slate-500 dark:text-slate-400';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const VIEWS = [['flat', 'Flat map'], ['walls', '3D map'], ['scan', '3D scan']];
const BODY = { front: 0.229, rear: 0.229, half: 0.394 };  // metres from the LiDAR, as in the towbot repository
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

/** The maps that Towbot has made, one for each time its mapping began. The robot sends them by itself. */
export default function Environments({ list, problem }) {
  const [id, setId] = useState(null), [view, setView] = useState('flat');
  const one = list?.find((e) => e.id === id) || list?.[0], now = view === 'scan' && !one?.points ? 'walls' : view;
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
                    <span className="block px-3 pt-2 text-sm font-semibold truncate">{day(e.began)}</span>
                    <span className={`block px-3 pb-2 text-xs ${SOFT}`}>{time(e.began)}, {Math.round(e.area)} m²</span>
                  </button>
                </li>
              ))}
            </ul>
            <section className={`${CARD} overflow-hidden`} aria-labelledby="environment-name">
              <div className={`px-4 sm:px-5 py-4 border-b ${LINE} flex flex-wrap items-center gap-3`}>
                <div className="mr-auto">
                  <h2 id="environment-name" className="text-lg font-semibold">{day(one.began)}</h2>
                  <p className={`text-sm ${SOFT}`}>{span(one)}, {Math.round(one.area)} m² of floor seen</p>
                </div>
                <div className="inline-flex rounded-lg bg-slate-200/70 dark:bg-slate-800 p-1" role="group" aria-label="How to show it">
                  {VIEWS.map(([key, name]) => (
                    <button key={key} type="button" aria-pressed={now === key} disabled={key === 'scan' && !one.points} title={key === 'scan' && !one.points ? 'No 3D scan was made with this map' : undefined} onClick={() => setView(key)}
                      className={`rounded-md px-3 py-1.5 text-sm font-semibold disabled:opacity-40 ${FOCUS} ${now === key ? 'bg-white dark:bg-slate-950 shadow-sm' : SOFT}`}>{name}</button>
                  ))}
                </div>
              </div>
              {now === 'flat' ? <Flat one={one} /> : <Solid one={one} view={now} />}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
