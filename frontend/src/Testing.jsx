import { useCallback, useEffect, useRef, useState } from 'react';
import { API_URL, Login, auth, pageToken, sendPassword, signOut, signedIn } from './Login';
import './index.css';

const SERVER = API_URL.replace(/\/api\/?$/, '');
const CONTROL = 'towbotic.control';
const TABS = [['live', 'Live'], ['manual', 'Manual control'], ['logs', 'Logs']];
const controlToken = () => sessionStorage.getItem(CONTROL) || '';

async function ask(path, method = 'GET', patience = 15000) {
  const reply = await fetch(`${API_URL}/testing${path}`, { method, signal: AbortSignal.timeout(patience), headers: { ...auth(), 'X-Control': controlToken() } });
  const value = await reply.json().catch(() => ({}));
  if (!reply.ok) throw Object.assign(new Error(value.error || 'Something went wrong.'), { status: reply.status });
  return value;
}

export default function Testing() {
  const [inside, setInside] = useState(signedIn);
  const [tab, setTab] = useState(() => (TABS.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'live'));
  const [state, setState] = useState(null);
  const [frame, setFrame] = useState('');
  const [problem, setProblem] = useState('');

  const leave = useCallback(() => {
    signOut();
    sessionStorage.removeItem(CONTROL);
    setFrame('');
    setState(null);
    setInside(false);
  }, []);

  const look = useCallback(async () => {
    try {
      setState(await ask('/state'));
      setProblem('');
    } catch (error) {
      if (error.status === 401) leave(); else setProblem('The website’s server does not answer.');
    }
  }, [leave]);
  // The robot's pages get a new address when the permission changes, because it is part of the address.
  const openFrame = useCallback(() => ask('/frame', 'POST').then(({ path }) => setFrame(SERVER + path)).catch(() => {}), []);

  useEffect(() => { document.title = 'Towbot testing'; }, []);
  useEffect(() => {
    if (!inside) return undefined;
    openFrame();
    look();
    const timer = setInterval(look, 5000);
    return () => clearInterval(timer);
  }, [inside, look, openFrame]);

  if (!inside) return <Login title="Towbot testing" subtitle="The same password as /admin" onDone={() => setInside(true)} />;

  const choose = (id) => { setTab(id); history.replaceState(null, '', `#${id}`); };
  const unlocked = () => { look(); openFrame(); };
  return (
    <div className="h-[100dvh] flex flex-col bg-slate-950 text-white">
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 border-b border-slate-800 bg-slate-900">
        <h1 className="font-bold">Towbot</h1>
        <nav className="flex gap-1" aria-label="Sections">
          {TABS.map(([id, name]) => (
            <button key={id} type="button" onClick={() => choose(id)} aria-current={tab === id ? 'page' : undefined}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium ${tab === id ? 'bg-amber-500 text-slate-900' : 'text-slate-300 hover:bg-slate-800'}`}>{name}</button>
          ))}
        </nav>
        <p className="ml-auto text-sm text-slate-300" role="status">
          <span className={`inline-block w-2 h-2 rounded-full mr-2 ${state?.online ? 'bg-emerald-400' : 'bg-slate-500'}`} />
          {problem || (!state ? 'Connecting…' : state.online ? 'Towbot is connected' : 'Towbot is offline')}
        </p>
        <button type="button" onClick={leave} className="text-sm text-slate-400 hover:text-white">Log out</button>
      </header>
      {tab !== 'logs' && state?.online && <Permission state={state} onUnlocked={unlocked} onLock={() => { sessionStorage.removeItem(CONTROL); unlocked(); }} />}
      <main className="flex-1 min-h-0">
        {/* Kept while another tab is open, so the chat stays where it was */}
        <div className={`h-full ${tab === 'live' ? '' : 'hidden'}`}>
          {state && !state.online ? <Offline /> : frame && state && <iframe key={frame} title="Towbot" src={frame} className="w-full h-full border-0" />}
        </div>
        {tab === 'manual' && (state && !state.online ? <Offline /> : state && frame && <Manual allowed={state.control} frame={frame} />)}
        {tab === 'logs' && <Logs />}
      </main>
    </div>
  );
}

const Offline = () => (
  <div className="h-full flex items-center justify-center p-6 text-center text-slate-300">
    <p>Towbot is off or has no internet.<br />This page connects by itself when it is back. Its logs are in the Logs tab.</p>
  </div>
);

function Permission({ state, onUnlocked, onLock }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  if (state.wifi) return <p className="px-4 py-1.5 text-sm bg-slate-900 text-emerald-300">You are on Towbot’s Wi-Fi, so you can control it.</p>;
  if (state.control) {
    return (
      <p className="px-4 py-1.5 text-sm bg-slate-900 text-amber-300">
        Control is unlocked until {new Date(state.until).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. Make sure somebody is beside Towbot.
        <button type="button" onClick={onLock} className="ml-3 underline">Lock</button>
      </p>
    );
  }
  if (!state.unlockable) return <p className="px-4 py-1.5 text-sm bg-slate-900 text-slate-300">You are not on Towbot’s Wi-Fi, so you can only watch and press STOP.</p>;
  const unlock = async (event) => {
    event.preventDefault();
    setError('');
    try {
      const { control } = await sendPassword('/testing/unlock', password, auth());
      sessionStorage.setItem(CONTROL, control);
      setPassword('');
      onUnlocked();
    } catch (problem) { setError(problem.message); }
  };
  return (
    <form onSubmit={unlock} className="flex flex-wrap items-center gap-2 px-4 py-2 text-sm bg-slate-900 text-slate-300">
      <label htmlFor="control">You are not on Towbot’s Wi-Fi. You can watch. To control it, enter the control password:</label>
      <input id="control" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)}
        className="px-3 py-1.5 rounded-lg bg-slate-700 border border-slate-600 text-white" />
      <button type="submit" className="px-3 py-1.5 rounded-lg bg-amber-500 text-slate-900 font-semibold">Unlock</button>
      {error && <span role="alert" className="text-red-400">{error}</span>}
    </form>
  );
}

const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function Manual({ allowed, frame }) {
  const [on, setOn] = useState(false);
  const [starting, setStarting] = useState(false);
  const [note, setNote] = useState('');
  const [alarm, setAlarm] = useState('');
  const [safe, setSafe] = useState(false);
  const [speed, setSpeed] = useState(50);
  const [held, setHeld] = useState([]);
  const now = useRef({ socket: null, beat: 0, held: new Set(), speed: 50 });

  const send = useCallback(() => {
    const { socket, beat, held: keys, speed: percent } = now.current;
    if (socket?.readyState !== 1 || !beat) return;
    const go = (plus, minus) => ((keys.has(plus) ? 1 : 0) - (keys.has(minus) ? 1 : 0)) * percent / 100;
    socket.send(JSON.stringify({ drive: [go('up', 'down'), go('left', 'right'), beat] }));
  }, []);
  const hold = useCallback((way, down) => {
    const { held: keys } = now.current;
    if (down === keys.has(way)) return;
    if (down) keys.add(way); else keys.delete(way);
    setHeld([...keys]);
    send();
  }, [send]);
  const finish = useCallback((why) => {
    const { socket } = now.current;
    now.current.held.clear();
    send();
    now.current.socket = null;
    socket?.close();
    setHeld([]);
    setOn(false);
    setStarting(false);
    if (why !== undefined) setNote(why);
  }, [send]);

  const begin = () => {
    setNote('');
    setAlarm('');
    setStarting(true);
    const socket = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/drive`);
    Object.assign(now.current, { socket, beat: 0 });
    socket.onopen = () => socket.send(JSON.stringify({ page: pageToken(), control: controlToken() }));
    socket.onmessage = ({ data }) => {
      if (socket !== now.current.socket) return;
      const message = JSON.parse(data);
      if (message.beat) { now.current.beat = message.beat; if (now.current.held.size) send(); }
      if (message.on) { setOn(true); setStarting(false); }
      if (message.off) finish(message.why);
    };
    socket.onclose = () => { if (socket === now.current.socket) finish('The connection was lost. Towbot stops by itself.'); };
  };

  const stop = async () => {
    finish('You pressed STOP.');
    for (let tries = 0; tries < 20; tries += 1) {
      try {
        await ask('/stop', 'POST', 2500);
        return setAlarm('');
      } catch { /* again */ }
      setAlarm('STOP did not get through. Use the power switch on the robot. Still trying…');
      await new Promise((resolve) => { setTimeout(resolve, 500); });
    }
    return setAlarm('STOP did not get through. Use the power switch on the robot.');
  };

  useEffect(() => {
    if (!on) return undefined;
    const key = (down) => (event) => {
      if (event.key === 'Escape' && down) return finish('You pressed Escape.');
      if (!(event.key in KEYS)) return undefined;
      event.preventDefault();
      return hold(KEYS[event.key], down);
    };
    // A key that the browser never reports as released must not keep the robot driving.
    const away = () => finish('This window was left, so manual control ended.');
    const hidden = () => { if (document.hidden) away(); };
    const press = key(true), release = key(false);
    addEventListener('keydown', press);
    addEventListener('keyup', release);
    addEventListener('blur', away);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      removeEventListener('keydown', press);
      removeEventListener('keyup', release);
      removeEventListener('blur', away);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, [on, hold, finish]);
  useEffect(() => () => { const { socket } = now.current; now.current.socket = null; socket?.close(); }, []);

  const pad = (way, sign, name, place) => (
    <button type="button" disabled={!on} aria-label={name} style={{ gridArea: place, touchAction: 'none' }}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); hold(way, true); }}
      onPointerUp={() => hold(way, false)} onPointerCancel={() => hold(way, false)} onLostPointerCapture={() => hold(way, false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`w-20 h-20 rounded-2xl text-3xl select-none disabled:opacity-30 ${held.includes(way) ? 'bg-amber-400 text-slate-900' : 'bg-slate-700'}`}>{sign}</button>
  );

  return (
    <div className="h-full overflow-auto p-4 grid gap-6 lg:grid-cols-[1fr_20rem] content-start">
      {/* Not clickable: a click into the frame would take the arrow keys away */}
      <iframe title="Camera and LiDAR" src={`${frame}watch`} tabIndex={-1} className="w-full aspect-[7/4] max-h-[75vh] border-0 pointer-events-none" />
      <section className="space-y-4" aria-label="Manual control">
        <button type="button" onPointerDown={(e) => { if (!e.button) stop(); }} onClick={(e) => { if (!e.detail) stop(); }}
          className="sticky top-0 z-10 w-full py-4 rounded-2xl bg-red-600 hover:bg-red-500 text-2xl font-black tracking-wide">STOP</button>
        {alarm && <p role="alert" className="p-3 rounded-lg bg-red-900 font-semibold">{alarm}</p>}
        <p className="p-3 rounded-lg bg-amber-950 text-amber-200 text-sm">
          There is no collision guard here. Towbot drives into whatever is in the way, and the picture is a little late.
        </p>
        {on ? (
          <button type="button" onClick={() => finish('Manual control is off.')} className="w-full py-3 rounded-lg bg-slate-700 font-semibold">End manual control</button>
        ) : (
          <>
            <label className="flex gap-2 text-sm">
              <input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} />
              Somebody is beside Towbot and can reach its power switch
            </label>
            <button type="button" disabled={!allowed || !safe || starting} onClick={begin}
              className="w-full py-3 rounded-lg bg-amber-500 text-slate-900 font-semibold disabled:opacity-40">{starting ? 'Starting…' : 'Take control'}</button>
            {!allowed && <p className="text-sm text-slate-400">Control is locked. See the line at the top.</p>}
          </>
        )}
        {note && !on && <p role="status" className="text-sm text-slate-300">{note}</p>}
        <div className="grid gap-2 justify-center" style={{ gridTemplateAreas: "'. up .' 'left . right' '. down .'" }}>
          {pad('up', '▲', 'Forward', 'up')}{pad('left', '◀', 'Turn left', 'left')}
          {pad('right', '▶', 'Turn right', 'right')}{pad('down', '▼', 'Backward', 'down')}
        </div>
        <label className="block text-sm">
          Speed: {speed}%
          <input type="range" min="50" max="100" step="5" value={speed} className="w-full"
            onKeyDown={(e) => { if (e.key in KEYS) e.preventDefault(); }}
            onChange={(e) => { now.current.speed = Number(e.target.value); setSpeed(now.current.speed); }} />
        </label>
        <p className="text-sm text-slate-400">Hold an arrow, on the screen or on the keyboard. Let go to stop. Escape ends it.</p>
      </section>
    </div>
  );
}

const nameOf = (file) => file.slice(16).replace(/ \(\w+\)\.md$/, '');
const dayOf = (file) => new Date(`${file.slice(0, 10)}T${file.slice(11, 13)}:${file.slice(13, 15)}`)
  .toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function Logs() {
  const [logs, setLogs] = useState(null);
  const [open, setOpen] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const load = () => ask('/logs').then((value) => { setLogs(value.logs); setError(''); }).catch((e) => setError(e.message));
    load();
    const timer = setInterval(load, 30000);
    return () => clearInterval(timer);
  }, []);
  const show = async (name) => {
    try { setOpen({ name, text: (await ask(`/logs/${encodeURIComponent(name)}`)).text }); setError(''); } catch (e) { setError(e.message); }
  };
  const download = () => {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([open.text], { type: 'text/markdown' })), download: open.name });
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="h-full grid md:grid-cols-[20rem_1fr] min-h-0">
      <nav className={`overflow-auto border-r border-slate-800 p-3 ${open ? 'hidden md:block' : ''}`} aria-label="Logs">
        {error && <p role="alert" className="p-2 text-red-400 text-sm">{error}</p>}
        {!logs && !error && <p className="p-2 text-slate-400 text-sm">Loading…</p>}
        {logs?.length === 0 && <p className="p-2 text-slate-400 text-sm">No logs yet. One appears here shortly after a chat goes quiet.</p>}
        {logs?.map(({ name }) => (
          <button key={name} type="button" onClick={() => show(name)} aria-current={open?.name === name || undefined}
            className={`block w-full text-left px-3 py-2 rounded-lg ${open?.name === name ? 'bg-slate-700' : 'hover:bg-slate-800'}`}>
            <span className="block font-medium">{nameOf(name)}</span><span className="text-sm text-slate-400">{dayOf(name)}</span>
          </button>
        ))}
      </nav>
      <article className={`overflow-auto p-4 md:p-8 ${open ? '' : 'hidden md:block'}`}>
        {open ? (
          <>
            <div className="flex gap-4 mb-4 text-sm">
              <button type="button" onClick={() => setOpen(null)} className="md:hidden underline">Back</button>
              <button type="button" onClick={download} className="underline text-slate-300">Download</button>
            </div>
            <Markdown text={open.text} />
          </>
        ) : <p className="text-slate-400">Choose a log.</p>}
      </article>
    </div>
  );
}

/** Headings, lists and bold, which is all that the reports use. Everything becomes text, never HTML. */
function Markdown({ text }) {
  const words = (line) => line.split(/(\*\*[^*]+\*\*)/).map((part, i) => (/^\*\*[^*]+\*\*$/.test(part) ? <strong key={i}>{part.slice(2, -2)}</strong> : part));
  return (
    <div className="max-w-3xl leading-relaxed text-slate-200">
      {text.split('\n').map((line, i) => {
        const heading = line.match(/^(#{1,4}) (.*)/), item = line.match(/^(\s*)(?:[-*]|\d+\.) (.*)/);
        if (heading) {
          return heading[1].length === 1 ? <h2 key={i} className="text-2xl font-bold mb-3 text-white">{words(heading[2])}</h2>
            : <h3 key={i} className="text-lg font-semibold mt-6 mb-2 text-white">{words(heading[2])}</h3>;
        }
        if (item) return <p key={i} className="flex gap-2 mb-1" style={{ paddingLeft: `${item[1].length / 2 + 0.25}rem` }}><span>•</span><span className="min-w-0 break-words">{words(item[2])}</span></p>;
        return line.trim() ? <p key={i} className="mb-2 break-words">{words(line)}</p> : null;
      })}
    </div>
  );
}
