import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { API_URL, Login, auth, pageToken, sendPassword, signOut, signedIn } from './Login';
import Environments, { forgetEnvironments, lasting, modelName } from './Environments';
import Lessons, { without } from './Lessons';
import { cost, money, worthNote } from './prices';
import './index.css';

const SERVER = API_URL.replace(/\/api\/?$/, '');
const CONTROL = 'towbotic.control';
const TABS = [
  ['overview', 'Overview', 'M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10'],
  ['live', 'Live', 'M15 10l5-3v10l-5-3M4 6h9a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2z'],
  ['environments', 'Environments', 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14'],
  ['manual', 'Manual control', 'M12 3v18M3 12h18M12 3L9 6M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3'],
  ['logs', 'Logs', 'M7 3h7l5 5v11a2 2 0 01-2 2H7a2 2 0 01-2-2V5a2 2 0 012-2zM14 3v5h5M9 13h6M9 17h6'],
  ['memory', 'Memory', 'M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5M3 17l9 5 9-5'],
];
const LINE = 'border-slate-200 dark:border-slate-800';
const CARD = `rounded-xl border ${LINE} bg-white dark:bg-slate-900 shadow-sm`;
const SOFT = 'text-slate-500 dark:text-slate-400';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const PRIMARY = `rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold px-3.5 py-2.5 shadow-sm disabled:opacity-40 disabled:hover:bg-blue-600 ${FOCUS}`;
const PLAIN = `rounded-lg border ${LINE} bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold px-3.5 py-2.5 shadow-sm ${FOCUS}`;
const PAGE = sessionStorage.getItem('towbotic.me') || Array.from(crypto.getRandomValues(new Uint8Array(12)), (v) => v.toString(16).padStart(2, '0')).join('');  // this page, for the server. A reload keeps it
sessionStorage.setItem('towbotic.me', PAGE);
const controlToken = () => sessionStorage.getItem(CONTROL) || '';

async function ask(path, method = 'GET', patience = 15000, body = undefined) {
  const reply = await fetch(`${API_URL}/testing${path}`, { method, signal: AbortSignal.timeout(patience), headers: { ...auth(), 'X-Control': controlToken(), 'X-Page': PAGE, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body) });
  const value = await reply.json().catch(() => ({}));
  if (!reply.ok) throw Object.assign(new Error(value.error || 'Something went wrong.'), { status: reply.status });
  return value;
}

const Icon = ({ path, className = 'w-5 h-5' }) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className={`${className} flex-none`}><path d={path} /></svg>
);

const TONES = {
  good: ['bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-400/10 dark:text-emerald-300 dark:ring-emerald-400/20', 'bg-emerald-500'],
  warn: ['bg-amber-50 text-amber-800 ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-300 dark:ring-amber-400/20', 'bg-amber-500'],
  calm: ['bg-slate-100 text-slate-600 ring-slate-500/20 dark:bg-slate-400/10 dark:text-slate-300 dark:ring-slate-400/20', 'bg-slate-400'],
};
const Badge = ({ tone, children }) => (
  <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset whitespace-nowrap ${TONES[tone][0]}`}>
    <span className={`w-1.5 h-1.5 rounded-full ${TONES[tone][1]}`} />{children}
  </span>
);

export default function Testing() {
  const [inside, setInside] = useState(signedIn);
  const [tab, setTab] = useState(() => (TABS.some(([id]) => id === location.hash.slice(1)) ? location.hash.slice(1) : 'overview'));
  const [state, setState] = useState(null);
  const [frame, setFrame] = useState('');
  const [problem, setProblem] = useState('');
  const [logs, setLogs] = useState(null);
  const [logsProblem, setLogsProblem] = useState('');
  const [open, setOpen] = useState(null);
  const [memory, setMemory] = useState(null);
  const [memoryProblem, setMemoryProblem] = useState('');
  const [gone, setGone] = useState([]);  // the lessons that were forgotten here
  const known = useMemo(() => without(memory, gone), [memory, gone]);
  const [maps, setMaps] = useState(null);
  const [mapsProblem, setMapsProblem] = useState('');
  const [watching, setWatching] = useState(false);  // somebody here is beside Towbot, so others may use the chat from elsewhere

  const leave = useCallback(() => {
    signOut();
    sessionStorage.removeItem(CONTROL);
    setFrame('');
    setState(null);
    setLogs(null);
    setOpen(null);
    setMemory(null);
    forgetFilms();
    setMaps(null);
    setWatching(false);
    forgetEnvironments();
    setInside(false);
  }, []);

  const framed = useRef(false), openFrame = useRef();  // whether the address of the robot's pages is the one for the permission as it is now
  const look = useCallback(async () => {
    try {
      setState(await ask('/state'));
      setProblem('');
      if (!framed.current) openFrame.current();
    } catch (error) {
      if (error.status === 401) leave(); else setProblem('Website server not answering');
    }
  }, [leave]);
  // The robot's pages get a new address when the permission changes, because it is part of the address.
  openFrame.current = () => {
    framed.current = true;
    ask('/frame', 'POST').then(({ path }) => setFrame(SERVER + path)).catch(() => { framed.current = false; });  // look() tries again
  };

  useEffect(() => { document.title = 'Towbot console'; }, []);
  useEffect(() => {
    if (!inside) return undefined;
    const readLogs = () => ask('/logs').then((value) => { setLogs(value.logs); setLogsProblem(''); }).catch((e) => setLogsProblem(e.message));
    const readMemory = () => ask('/memory').then((value) => { setMemory(value); setMemoryProblem(''); }).catch((e) => setMemoryProblem(e.message));
    const readMaps = () => ask('/environments').then((value) => { setMaps(value.environments); setMapsProblem(''); }).catch((e) => setMapsProblem(e.message));
    openFrame.current();
    look();
    readLogs();
    readMemory();
    readMaps();
    const timers = [setInterval(look, 5000), setInterval(readLogs, 30000), setInterval(readMemory, 30000), setInterval(readMaps, 30000)];
    return () => timers.forEach(clearInterval);
  }, [inside, look]);

  useEffect(() => {
    if (!inside || !watching) return undefined;
    // Only while the page can be seen: somebody who looks at something else isn't watching
    const say = () => !document.hidden && ask('/supervise', 'POST', 8000, { page: PAGE, on: true }).catch((e) => { if (e.status === 403) setWatching(false); });
    say().then?.(look);
    const timer = setInterval(say, 7000);
    document.addEventListener('visibilitychange', say);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', say);
      ask('/supervise', 'POST', 8000, { page: PAGE, on: false }).then(look, () => {});
    };
  }, [inside, watching, look]);

  // While this is open on Towbot's Wi-Fi, a device elsewhere may take over what was armed here. The browser answers the server's pings by
  // itself, in a background tab too.
  // While Towbot is away for a moment nobody can tell which Wi-Fi this is, so what held before still does.
  const [home, setHome] = useState({ near: false, mine: false });
  useEffect(() => { if (state?.online) setHome({ near: Boolean(state.wifi), mine: Boolean(state.handover?.mine) }); }, [state]);
  const near = inside && home.near;
  useEffect(() => {
    if (!near) return undefined;
    let socket, timer, over = false;
    const open = () => {
      socket = new WebSocket(`${SERVER.replace(/^http/, 'ws')}/here`);
      socket.onopen = () => socket.send(JSON.stringify({ page: pageToken(), who: PAGE }));
      socket.onclose = () => { if (!over) timer = setTimeout(open, 2000); };
    };
    open();
    return () => { over = true; clearTimeout(timer); socket.close(); };
  }, [near]);
  // A laptop that falls asleep would end it, so its screen stays on. Browsers allow that only for a page that can be seen.
  const holding = near && home.mine;
  useEffect(() => {
    if (!holding || !navigator.wakeLock) return undefined;
    let lock, over = false;
    const keep = () => !document.hidden && navigator.wakeLock.request('screen').then((one) => { if (over) one.release(); else lock = one; }, () => {});
    keep();
    document.addEventListener('visibilitychange', keep);
    return () => { over = true; document.removeEventListener('visibilitychange', keep); lock?.release(); };
  }, [holding]);

  if (!inside) return <Login title="Towbot console" subtitle="The same password as /admin" onDone={() => setInside(true)} />;

  const choose = (id) => { setTab(id); history.replaceState(null, '', `#${id}`); };
  const show = async (name) => {
    choose('logs');
    try { setOpen({ name, text: (await ask(`/logs/${encodeURIComponent(name)}`)).text }); setLogsProblem(''); } catch (e) { setLogsProblem(e.message); }
  };
  const unlocked = () => { look(); openFrame.current(); };
  const small = tab === 'live';  // the robot's page has a list of its own at the left
  const online = Boolean(state?.online) && !problem, sure = problem ? null : state;  // without the server, nobody knows who has control now
  // The same permission as on the robot's own pages, which the server checks. It waits longer for the robot than this page usually does.
  const forget = online && state.control ? async (id) => { await ask(`/lessons/${id}/forget`, 'POST', 30000); setGone((ids) => [...ids, id]); } : null;
  const waiting = problem ? 'Website server not answering' : state ? 'No system detected' : 'Looking for Towbot…';
  return (
    <div className="h-[100dvh] flex flex-col lg:flex-row bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 antialiased">
      <aside className={`flex-none flex lg:flex-col items-center lg:items-stretch gap-1 border-b lg:border-b-0 lg:border-r ${LINE} bg-white dark:bg-slate-900 px-2 lg:px-3 lg:py-4 overflow-x-auto ${small ? 'lg:w-16' : 'lg:w-60'}`}>
        <div className="hidden lg:flex items-center gap-2.5 px-2 pb-5">
          <span className="w-7 h-7 flex-none rounded-lg bg-blue-600 text-white grid place-items-center text-sm font-bold">T</span>
          {!small && <span className="font-semibold">Towbot console</span>}
        </div>
        <nav className="flex lg:flex-col gap-1 w-full py-1.5 lg:py-0" aria-label="Sections">
          {TABS.map(([id, name, path]) => (
            <button key={id} type="button" onClick={() => choose(id)} aria-current={tab === id ? 'page' : undefined} aria-label={name} title={small ? name : undefined}
              className={`flex-1 lg:flex-none flex flex-col lg:flex-row items-center lg:gap-3 gap-0.5 rounded-lg px-2 lg:px-2.5 py-1.5 lg:py-2 text-[11px] lg:text-sm font-medium whitespace-nowrap ${FOCUS} ${tab === id
                ? 'bg-blue-50 text-blue-700 dark:bg-blue-500/15 dark:text-blue-300' : 'text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'}`}>
              <Icon path={path} /><span className={small ? 'lg:hidden' : ''}>{name.split(' ')[0]}<span className="hidden lg:inline">{name.slice(name.split(' ')[0].length)}</span></span>
            </button>
          ))}
        </nav>
        <div className={`hidden lg:flex flex-col gap-1 mt-auto pt-4 border-t ${LINE} text-sm`}>
          {[['Website analytics', 'M4 20V10M10 20V4M16 20v-7M21 20H3', () => { location.href = '/admin'; }], ['Log out', 'M15 12H4M8 8l-4 4 4 4M12 4h6a2 2 0 012 2v12a2 2 0 01-2 2h-6', leave]].map(([name, path, act]) => (
            <button key={name} type="button" onClick={act} aria-label={name} title={small ? name : undefined}
              className={`flex items-center gap-3 rounded-lg px-2.5 py-2 text-left ${SOFT} hover:bg-slate-100 dark:hover:bg-slate-800 ${FOCUS}`}><Icon path={path} />{!small && name}</button>
          ))}
        </div>
      </aside>

      <div className="flex-1 min-w-0 min-h-0 flex flex-col">
        <header className={`flex-none flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-3 border-b ${LINE} bg-white dark:bg-slate-900`}>
          <h1 className="text-lg font-semibold mr-auto">{TABS.find(([id]) => id === tab)[1]}</h1>
          <span role="status" className="flex flex-wrap gap-2">
            {problem ? <Badge tone="warn">{problem}</Badge> : <Badge tone={state?.online ? 'good' : 'calm'}>{!state ? 'Connecting…' : state.online ? 'Towbot online' : 'Towbot offline'}</Badge>}
            {sure?.online && <Badge tone={state.handover?.boss === 'other' ? 'warn' : state.wifi || state.handover?.boss === 'me' || (!state.control && state.invited && state.supervised) ? 'good' : state.control ? 'warn' : 'calm'}>{state.handover?.boss ? (state.handover.boss === 'me' ? 'You have control' : 'Another device has control') : state.wifi ? 'Control: on its Wi-Fi' : state.control ? `Control until ${clock(state.until)}` : state.invited && state.supervised ? 'Chat: supervised' : 'Watch only'}</Badge>}
            {watching && sure?.online && <Badge tone="good">You’re supervising</Badge>}
          </span>
          <button type="button" onClick={leave} className={`lg:hidden text-sm ${SOFT}`}>Log out</button>
        </header>
        {tab === 'live' && state?.online && state.wifi && state.invitable && (watching || !state.handover) && <Supervise on={watching} set={setWatching} />}
        {(tab === 'live' || tab === 'manual') && state?.online && !state.wifi && !(state.handover && (state.invited || state.control)) && <Permission chat={tab === 'live'} state={state} onUnlocked={unlocked} onLock={() => { sessionStorage.removeItem(CONTROL); unlocked(); }} />}
        {sure?.online && state.handover && (state.wifi || state.invited || state.control) && <Handover state={state} look={look} />}
        <main className="flex-1 min-h-0">
          {tab === 'overview' && <Overview state={sure} problem={logsProblem} mapping={maps?.find((one) => one.id === state?.mapping)} logs={logs} go={choose} show={show} />}
          {/* Kept while another tab is open, so the chat stays where it was */}
          <div className={`h-full ${tab === 'live' ? '' : 'hidden'}`}>
            {!online ? <EmptyLive title={waiting} go={choose} /> : frame && <iframe key={frame} title="Towbot" src={frame} className="block w-full h-full border-0" />}
          </div>
          {tab === 'environments' && <Environments list={maps} mapping={state?.mapping} rooms={known?.rooms} forget={forget} roomsProblem={memoryProblem} problem={mapsProblem} onChange={setMaps} />}
          {tab === 'manual' && <Manual online={online} waiting={waiting} allowed={Boolean(state?.control)} frame={frame} />}
          {tab === 'logs' && <Logs logs={logs} problem={logsProblem} open={open} show={show} close={() => setOpen(null)} />}
          {tab === 'memory' && <Memory memory={known} problem={memoryProblem} forget={forget} />}
        </main>
      </div>
    </div>
  );
}

const CAMERA = 'M15 10l5-3v10l-5-3M4 6h9a2 2 0 012 2v8a2 2 0 01-2 2H4a2 2 0 01-2-2V8a2 2 0 012-2zM3 3l18 18';
const LIDAR = 'M12 12h.01M8 8a5.7 5.7 0 000 8M16 8a5.7 5.7 0 010 8M5 5a9.9 9.9 0 000 14M19 5a9.9 9.9 0 010 14M3 3l18 18';
const MAP = 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2-6-2zM9 4v14M15 6v14M3 3l18 18';
const SYSTEM = 'M9 4h6a5 5 0 015 5v6a5 5 0 01-5 5H9a5 5 0 01-5-5V9a5 5 0 015-5zM9 11v2M15 11v2M3 3l18 18';

/** Stands where something of the robot is shown while there is no robot. */
const Missing = ({ icon, text, className = '' }) => (
  <div className={`grid place-items-center rounded-xl border border-dashed border-slate-700 bg-slate-900 text-slate-400 p-4 ${className}`}>
    <span className="flex flex-col items-center gap-2 text-sm text-center"><Icon path={icon} className="w-7 h-7" />{text}</span>
  </div>
);

/** From above: the LiDAR or the SLAM map, the same switch as on the robot's own page. */
function EmptyAbove() {
  const [map, setMap] = useState(false);
  return (
    <>
      <div role="group" aria-label="View from above" className="flex gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800">
        {[[false, 'LiDAR'], [true, 'SLAM map']].map(([value, name]) => (
          <button key={name} type="button" aria-pressed={map === value} onClick={() => setMap(value)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm ${FOCUS} ${map === value ? 'font-semibold bg-white dark:bg-slate-900 shadow-sm' : SOFT}`}>{name}</button>
        ))}
      </div>
      <Missing icon={map ? MAP : LIDAR} text={map ? 'No SLAM map' : 'No LiDAR feed'} className="aspect-square" />
    </>
  );
}

/** The Live tab without a robot: the same places as on the robot's own page. */
const EmptyLive = ({ title, go }) => (
  <div className="h-full overflow-auto lg:overflow-hidden grid lg:grid-cols-[minmax(0,1fr)_20rem]">
    <div className="min-h-[24rem] lg:min-h-0 flex flex-col">
      <div className="flex-1 grid place-items-center p-6 text-center">
        <div className="max-w-sm">
          <span className={`inline-block mb-3 ${SOFT}`}><Icon path={SYSTEM} className="w-10 h-10" /></span>
          <h2 className="font-semibold">{title}</h2>
          <p className={`mt-1 mb-5 text-sm ${SOFT}`}>Towbot may be off or without internet. The chat, camera, LiDAR and map appear here by themselves when it connects.</p>
          <button type="button" onClick={() => go('logs')} className={PLAIN}>Read the logs</button>
        </div>
      </div>
      <div className={`flex gap-3 p-4 border-t ${LINE} bg-white dark:bg-slate-900`}>
        <input disabled aria-label="Message Towbot" placeholder="Towbot can’t be reached" className={`flex-1 min-w-0 px-3.5 py-2.5 rounded-lg border ${LINE} bg-slate-50 dark:bg-slate-800 placeholder-slate-400`} />
        <button type="button" disabled className={PRIMARY}>Send</button>
      </div>
    </div>
    <div className={`p-4 space-y-3 border-t lg:border-t-0 lg:border-l ${LINE} bg-white dark:bg-slate-900 lg:overflow-auto`}>
      <h2 className="text-sm font-semibold">Live view</h2>
      <Missing icon={CAMERA} text="No camera feed" className="aspect-[4/3]" />
      <EmptyAbove />
      <p className={`text-sm ${SOFT}`}>Ultrasonic: no signal</p>
    </div>
  </div>
);

/** On Towbot's Wi-Fi: lets others use the chat from elsewhere, as long as this page is open. */
const Supervise = ({ on, set }) => (
  <p className={`flex-none flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-2 text-sm border-b ${LINE} ${on ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-200' : SOFT}`}>
    {on ? 'You’re supervising, so Towbot can be prompted from elsewhere with the remote password. Stay beside it and keep this page in front.'
      : 'Beside Towbot? Supervise it, and somebody else can prompt it from elsewhere.'}
    <button type="button" onClick={() => set(!on)} className={on ? 'font-semibold underline' : PLAIN}>{on ? 'Stop supervising' : 'I’m supervising'}</button>
  </p>
);

/** Towbot was armed on a laptop that is still on its Wi-Fi, so another device may take over. */
function Handover({ state: { handover: { mine, boss }, wifi, invitable }, look }) {
  const [error, setError] = useState('');
  const take = (on) => ask('/take', 'POST', 8000, { on }).then(() => setError(''), (problem) => setError(problem.message)).then(look);
  const [text, button, on] = boss === 'me' ? ['You have control. It lasts while the laptop that armed Towbot stays on its Wi-Fi with this page open.', 'Give it back', false]
    : boss ? ['Another device has taken over Towbot. STOP still works here.', mine ? 'Take it back' : 'Take over', true]
      : mine ? [invitable ? 'You armed Towbot here, so your phone can take over from anywhere. Keep this page open and this laptop awake. STOP here ends that.' : 'You armed Towbot here.']
        : ['Towbot was armed on a laptop on its Wi-Fi. You can take over completely.', 'Take over', true];
  return (
    <div role="status" className={`flex-none flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-2 text-sm border-b ${LINE} ${boss === 'other' ? 'bg-amber-50 text-amber-900 dark:bg-amber-400/10 dark:text-amber-200' : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-200'}`}>
      {text}
      {button && <button type="button" onClick={() => take(on)} className={on ? PRIMARY : 'py-1 font-semibold underline'}>{button}</button>}
      {boss === 'me' && !wifi && <span>Make sure somebody is beside Towbot.</span>}
      {error && <span role="alert" className="text-red-600 dark:text-red-400">{error}</span>}
    </div>
  );
}

function Permission({ state, chat, onUnlocked, onLock }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const bar = `flex-none flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 py-2 text-sm border-b ${LINE}`;
  if (state.control) {
    return (
      <p className={`${bar} bg-amber-50 text-amber-900 dark:bg-amber-400/10 dark:text-amber-200`}>
        You are away from Towbot’s Wi-Fi. Make sure somebody is beside it.
        <button type="button" onClick={onLock} className="font-semibold underline">Lock control</button>
      </p>
    );
  }
  if (chat && state.invited) {
    return (
      <p role="status" className={`${bar} ${state.supervised ? 'bg-emerald-50 text-emerald-900 dark:bg-emerald-400/10 dark:text-emerald-200' : 'bg-amber-50 text-amber-900 dark:bg-amber-400/10 dark:text-amber-200'}`}>
        {state.supervised ? 'Somebody beside Towbot is supervising, so you can prompt it from here.'
          : 'Waiting for a supervisor. Somebody on Towbot’s Wi-Fi has to open this page and press “I’m supervising” under Live, or arm Towbot there.'}
        <button type="button" onClick={onLock} className="font-semibold underline">Lock</button>
      </p>
    );
  }
  const remote = (chat || state.handover) && state.invitable;
  if (!state.unlockable && !remote) return <p className={`${bar} ${SOFT}`}>You are not on Towbot’s Wi-Fi, so you can only watch and press STOP.</p>;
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
    <form onSubmit={unlock} className={bar}>
      <label htmlFor="control" className={SOFT}>You are not on Towbot’s Wi-Fi, so you can only watch. {remote ? (state.handover ? 'Towbot was armed on a laptop there. Password to take over:' : 'Password to prompt it from here:') : 'Control password:'}</label>
      <input id="control" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)}
        className={`px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 ${FOCUS}`} />
      <button type="submit" className={PRIMARY}>Unlock</button>
      {error && <span role="alert" className="text-red-600 dark:text-red-400">{error}</span>}
    </form>
  );
}

const clock = (time) => new Date(time).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const moment = (time) => new Date(time).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const many = (n, word) => `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
const nameOf = (file) => file.slice(16).replace(/ \(\w+\)\.md$/, '');
const dayOf = (file) => new Date(`${file.slice(0, 10)}T${file.slice(11, 13)}:${file.slice(13, 15)}`)
  .toLocaleString([], { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });


function Overview({ state, mapping, logs, problem, go, show }) {
  const sum = (key) => (logs || []).reduce((total, log) => total + (log[key] || 0), 0);
  const runs = (logs || []).map((log) => log.run).filter(Boolean), worth = (run) => cost(run)?.dollars || 0;
  const total = (what) => runs.reduce((all, run) => all + what(run), 0), planned = runs.length > 0 && runs.every((run) => run.plan);
  const tiles = [
    ['Chats', logs && logs.length.toLocaleString(), logs && many(sum('asks'), 'request')],
    ['Chat time', runs.length ? lasting(total((run) => run.ended - run.began)) : null, runs.length ? `Towbot worked ${lasting(total((run) => run.working || 0))}` : ''],
    ['Claude usage', runs.length ? money(total(worth)) : null, planned ? 'API value, covered by your plan' : 'At API prices'],
    ['Distance driven', logs && `${sum('metres').toFixed(1)} m`, logs && many(sum('moves'), 'move')],
    ['Guard stops', logs && sum('stops').toLocaleString(), 'Moves stopped or refused'],
    ['Connection', state && (state.online ? 'Online' : 'Offline'), state?.online ? `Since ${new Date(state.since).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}` : 'Connects by itself'],
  ];
  const recent = (logs || []).slice(0, 8), longest = Math.max(...recent.map((log) => log.metres || 0), 0.1);
  return (
    <div className="h-full overflow-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
        <dl className="grid grid-cols-2 lg:grid-cols-3 gap-4">
          {tiles.map(([name, value, note]) => (
            <div key={name} className={`${CARD} p-4 sm:p-5`}>
              <dt className={`text-sm font-medium ${SOFT}`}>{name}</dt>
              <dd className="mt-2 text-2xl sm:text-3xl font-semibold tracking-tight">{value ?? '–'}</dd>
              <dd className={`mt-1 text-sm ${SOFT}`}>{note || ' '}</dd>
            </div>
          ))}
        </dl>
        <section className={CARD} aria-labelledby="recent">
          <div className={`flex flex-wrap items-center gap-3 px-4 sm:px-5 py-4 border-b ${LINE}`}>
            <div className="mr-auto">
              <h2 id="recent" className="font-semibold">Recent chats</h2>
              <p className={`text-sm ${SOFT}`}>What Towbot was asked, how long it took and how far it drove</p>
            </div>
            <button type="button" onClick={() => go('live')} className={PRIMARY}>Open live view</button>
          </div>
          {problem && <p role="alert" className="px-5 py-3 text-sm text-red-600 dark:text-red-400">{problem}</p>}
          {logs?.length === 0 ? <p className={`p-8 text-center text-sm ${SOFT}`}>No chats yet. One appears here shortly after it goes quiet.</p> : (
            <table className="w-full text-sm text-left">
              <thead className={`text-xs ${SOFT}`}>
                <tr className={`border-b ${LINE}`}>
                  <th className="font-medium px-4 sm:px-5 py-3">Chat</th>
                  <th className="font-medium px-3 py-3 hidden md:table-cell">Model</th>
                  <th className="font-medium px-3 py-3 text-right hidden md:table-cell">Chat time</th>
                  <th className="font-medium px-3 py-3 text-right hidden md:table-cell">Claude usage</th>
                  <th className="font-medium px-3 py-3 text-right hidden md:table-cell">Requests</th>
                  <th className="font-medium px-3 py-3 text-right hidden md:table-cell">Moves</th>
                  <th className="font-medium px-3 py-3 text-right hidden md:table-cell">Guard stops</th>
                  <th className="font-medium px-4 sm:px-5 py-3 w-28 sm:w-52">Distance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recent.map((log) => (
                  <tr key={log.name} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td className="px-4 sm:px-5 py-3">
                      <button type="button" onClick={() => show(log.name)} className={`text-left font-medium hover:text-blue-600 dark:hover:text-blue-400 ${FOCUS}`}>{nameOf(log.name)}</button>
                      <span className={`block ${SOFT}`}>{dayOf(log.name)}</span>
                      {log.run && <span className={`block md:hidden ${SOFT}`}>{modelsOf(log.run).slice(0, 1).map((name) => `${name}, `)}{lasting(log.run.ended - log.run.began)}, {money(worth(log.run))}</span>}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap hidden md:table-cell">
                      {modelsOf(log.run)[0] || '–'}
                      {modelsOf(log.run).length > 1 && <span className={`block ${SOFT}`}>also {modelsOf(log.run).slice(1).join(', ')}</span>}
                    </td>
                    <td className="px-3 py-3 text-right whitespace-nowrap hidden md:table-cell">
                      {log.run ? lasting(log.run.ended - log.run.began) : '–'}
                      {log.run?.working != null && <span className={`block ${SOFT}`}>{lasting(log.run.working)} working</span>}
                    </td>
                    <td className="px-3 py-3 text-right tabular-nums hidden md:table-cell">{log.run ? money(worth(log.run)) : '–'}</td>
                    {['asks', 'moves', 'stops'].map((key) => <td key={key} className="px-3 py-3 text-right tabular-nums hidden md:table-cell">{log[key]}</td>)}
                    <td className="px-4 sm:px-5 py-3">
                      <span className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-3">
                        <span className="sm:order-2 sm:w-14 sm:text-right tabular-nums">{(log.metres || 0).toFixed(1)} m</span>
                        <span className="flex-1 h-2"><span className="block h-2 rounded-r bg-blue-600 dark:bg-blue-500" style={{ width: `${(log.metres || 0) / longest * 100}%` }} /></span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          {runs.length > 0 && <p className={`px-4 sm:px-5 py-3 border-t ${LINE} text-xs ${SOFT}`}>{worthNote(runs)}</p>}
        </section>
        <section className={`${CARD} px-4 sm:px-5 py-4`} aria-labelledby="now-live">
          <h2 id="now-live" className="font-semibold">What’s live</h2>
          <dl className="mt-3 grid sm:grid-cols-3 gap-4 text-sm">
            {[['Website', `Updated ${moment(__BUILT__)}`, ''],
              ['Towbot’s software', state?.version ? `Updated ${moment(state.version.at * 1000)}` : 'Not known yet', state?.version ? `Version ${state.version.commit}` : 'Towbot tells it when it connects'],
              ['Mapping now', state?.mapping ? (mapping ? mapping.name || `Environment ${mapping.number}` : 'A new map') : 'Nothing', state?.mapping ? '' : state?.online ? 'No map is being made' : 'Towbot is offline']].map(([name, value, note]) => (
                <div key={name}><dt className={SOFT}>{name}</dt><dd className="font-semibold">{value}</dd>{note && <dd className={`text-xs ${SOFT}`}>{note}</dd>}</div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}

/** The models of a chat by their names, the one that did the most first: after it come Towbot's helpers, and before 2027 a model could change within a chat. */
const modelsOf = (run) => (cost(run)?.rows || []).sort((a, b) => b.tokens - a.tokens).map((row) => modelName(row.model));

const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };

function Manual({ online, waiting, allowed, frame }) {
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
    socket.onopen = () => socket.send(JSON.stringify({ page: pageToken(), control: controlToken(), who: PAGE }));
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
    const letGo = () => { now.current.held.clear(); setHeld([]); send(); };
    const key = (down) => (event) => {
      // A Mac doesn't say when a key is released while ⌘ is down, so nothing is held with it
      if (event.key === 'Meta' || event.metaKey) { if (now.current.held.size) letGo(); return undefined; }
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
  }, [on, hold, finish, send]);
  useEffect(() => () => { const { socket } = now.current; now.current.socket = null; socket?.close(); }, []);

  const pad = (way, turn, name, place) => (
    <button type="button" disabled={!on} aria-label={name} style={{ gridArea: place, touchAction: 'none' }}
      onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); hold(way, true); }}
      onPointerUp={() => hold(way, false)} onPointerCancel={() => hold(way, false)} onLostPointerCapture={() => hold(way, false)}
      onContextMenu={(e) => e.preventDefault()}
      className={`w-20 h-20 grid place-items-center rounded-xl border select-none disabled:opacity-40 ${FOCUS} ${held.includes(way)
        ? 'bg-blue-600 border-blue-600 text-white' : `${LINE} bg-slate-50 dark:bg-slate-800 enabled:hover:bg-slate-100 dark:enabled:hover:bg-slate-700`}`}>
      <span style={{ transform: `rotate(${turn}deg)` }}><Icon path="M12 19V5M5 12l7-7 7 7" className="w-7 h-7" /></span>
    </button>
  );

  return (
    <div className="h-full overflow-auto">
      <div className="max-w-7xl mx-auto p-4 sm:p-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] items-start">
        <section className={`${CARD} overflow-hidden`} aria-labelledby="seen">
          <h2 id="seen" className={`px-4 sm:px-5 py-3.5 font-semibold border-b ${LINE}`}>Camera and LiDAR</h2>
          {/* Not clickable: a click into the frame would take the arrow keys away */}
          <div className="bg-[#020617] p-3">
            {online && frame ? <iframe title="Camera and LiDAR" src={`${frame}watch`} tabIndex={-1} className="block w-full aspect-[2/1] border-0 pointer-events-none" /> : (
              <div className="grid grid-cols-[4fr_3fr] gap-3">
                <Missing icon={CAMERA} text="No camera feed" className="aspect-[4/3]" />
                <Missing icon={LIDAR} text="No LiDAR feed" />
              </div>
            )}
          </div>
        </section>
        <section className={CARD} aria-label="Manual control">
          <div className="sticky top-0 z-10 p-4 sm:p-5 pb-3 sm:pb-3 rounded-t-xl bg-white dark:bg-slate-900">
            <button type="button" onPointerDown={(e) => { if (!e.button) stop(); }} onClick={(e) => { if (!e.detail) stop(); }}
              className="w-full py-4 rounded-xl bg-red-600 hover:bg-red-500 text-white text-2xl font-bold shadow-sm focus-visible:outline focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-red-600">STOP</button>
          </div>
          <div className="p-4 sm:p-5 pt-1 sm:pt-1 space-y-4">
            {alarm && <p role="alert" className="p-3 rounded-lg bg-red-600 text-white font-semibold">{alarm}</p>}
            <p className="p-3 rounded-lg text-sm bg-amber-50 text-amber-900 ring-1 ring-inset ring-amber-600/20 dark:bg-amber-400/10 dark:text-amber-200">
              <strong className="font-semibold">No collision guard here.</strong> Towbot drives into whatever is in the way, and the picture is a little late.
            </p>
            {on ? (
              <button type="button" onClick={() => finish('Manual control is off.')} className={`w-full ${PLAIN}`}>End manual control</button>
            ) : (
              <>
                <label className="flex gap-2.5 text-sm">
                  <input type="checkbox" checked={safe} onChange={(e) => setSafe(e.target.checked)} className="mt-0.5 w-4 h-4 flex-none accent-blue-600" />
                  Somebody is beside Towbot and can reach its power switch
                </label>
                <button type="button" disabled={!online || !allowed || !safe || starting} onClick={begin} className={`w-full ${PRIMARY}`}>{starting ? 'Starting…' : 'Take control'}</button>
                {!online ? <p className={`text-sm ${SOFT}`}>{waiting}. The controls work again when Towbot connects.</p>
                  : !allowed && <p className={`text-sm ${SOFT}`}>Control is locked. See the line at the top.</p>}
              </>
            )}
            {note && !on && <p role="status" className={`text-sm ${SOFT}`}>{note}</p>}
            <div className="grid gap-2 justify-center" style={{ gridTemplateAreas: "'. up .' 'left . right' '. down .'" }}>
              {pad('up', 0, 'Forward', 'up')}{pad('left', -90, 'Turn left', 'left')}
              {pad('right', 90, 'Turn right', 'right')}{pad('down', 180, 'Backward', 'down')}
            </div>
            <label className="block text-sm font-medium">
              <span className="flex justify-between">Speed <span className="tabular-nums">{speed}%</span></span>
              <input type="range" min="50" max="100" step="5" value={speed} className="mt-2 w-full accent-blue-600"
                onKeyDown={(e) => { if (e.key in KEYS) e.preventDefault(); }}
                onChange={(e) => { now.current.speed = Number(e.target.value); setSpeed(now.current.speed); }} />
            </label>
            <p className={`text-sm ${SOFT}`}>Hold an arrow, on the screen or on the keyboard. Let go to stop. Escape ends it.</p>
          </div>
        </section>
      </div>
    </div>
  );
}

function Logs({ logs, problem, open, show, close }) {
  const [words, setWords] = useState('');
  const found = logs?.filter(({ name }) => `${nameOf(name)} ${dayOf(name)}`.toLowerCase().includes(words.trim().toLowerCase()));
  const about = open && logs?.find(({ name }) => name === open.name);
  const download = () => {
    const link = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([open.text], { type: 'text/markdown' })), download: open.name });
    link.click();
    URL.revokeObjectURL(link.href);
  };
  return (
    <div className="h-full grid grid-rows-1 md:grid-cols-[20rem_minmax(0,1fr)]">
      <nav className={`min-h-0 flex-col border-r ${LINE} bg-white dark:bg-slate-900 ${open ? 'hidden md:flex' : 'flex'}`} aria-label="Logs">
        <div className={`p-3 border-b ${LINE}`}>
          <input id="search" type="search" placeholder="Search by title or date" aria-label="Search logs" value={words} onChange={(e) => setWords(e.target.value)}
            className={`w-full px-3 py-2 text-base md:text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 ${FOCUS}`} />
        </div>
        <div className="flex-1 overflow-auto divide-y divide-slate-100 dark:divide-slate-800">
          {problem && <p role="alert" className="p-4 text-red-600 dark:text-red-400 text-sm">{problem}</p>}
          {!logs && !problem && <p className={`p-4 text-sm ${SOFT}`}>Loading…</p>}
          {found?.length === 0 && <p className={`p-4 text-sm ${SOFT}`}>{logs.length ? 'No log matches.' : 'No logs yet. One appears here shortly after a chat goes quiet.'}</p>}
          {found?.map((log) => (
            <button key={log.name} type="button" onClick={() => show(log.name)} aria-current={open?.name === log.name || undefined}
              className={`block w-full text-left px-4 py-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 ${open?.name === log.name ? 'bg-blue-50 dark:bg-blue-500/15' : 'hover:bg-slate-50 dark:hover:bg-slate-800'}`}>
              <span className="block font-medium">{nameOf(log.name)}</span>
              <span className={`block mt-0.5 ${SOFT}`}>{[dayOf(log.name), modelsOf(log.run)[0]].filter(Boolean).join(', ')}</span>
            </button>
          ))}
        </div>
      </nav>
      <div className={`min-h-0 overflow-auto p-4 sm:p-6 ${open ? '' : 'hidden md:block'}`}>
        {open ? (
          <article className={`${CARD} max-w-4xl mx-auto`}>
            <div className={`flex flex-wrap items-center gap-2 px-4 sm:px-6 py-3 border-b ${LINE}`}>
              <button type="button" onClick={close} className={`md:hidden ${PLAIN}`}>Back</button>
              <span className={`text-sm mr-auto ${SOFT}`}>{about && many(about.stops, 'guard stop')}</span>
              <button type="button" onClick={download} className={PLAIN}>Download</button>
            </div>
            <Markdown text={open.text} />
          </article>
        ) : <div className={`h-full grid place-items-center text-sm ${SOFT}`}>Choose a log to read it.</div>}
      </div>
    </div>
  );
}

const films = new Map();  // sha256 -> the address of a drawing in this browser. An <img> can't send the permission itself
const forgetFilms = () => { films.forEach((film) => film.then(URL.revokeObjectURL, () => {})); films.clear(); };
function getFilm(sha) {
  if (!films.has(sha)) {
    const film = fetch(`${API_URL}/testing/memory/${sha}`, { headers: auth(), signal: AbortSignal.timeout(30000) })
      .then((reply) => { if (!reply.ok) throw new Error('No drawing'); return reply.blob(); }).then((blob) => URL.createObjectURL(blob));
    films.set(sha, film);
    film.catch(() => films.delete(sha));  // it may still be on its way from the robot. The next look tries again
  }
  return films.get(sha);
}

/** A drawing of Towbot from above. While paused it shows the first picture. */
function Film({ item, title, moving, tick }) {
  const [drawing, setDrawing] = useState(null);  // {sha, address}
  const [near, setNear] = useState(false);
  const box = useRef(null), still = useRef(null), picture = useRef(null);
  useEffect(() => {
    const watch = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { setNear(true); watch.disconnect(); } }, { rootMargin: '300px' });
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);
  useEffect(() => {
    let here = true;
    if (near && item.film) getFilm(item.film).then((address) => here && setDrawing({ sha: item.film, address }), () => {});
    return () => { here = false; };
  }, [near, item.film, tick]);
  const freeze = () => still.current?.getContext('2d').drawImage(picture.current, 0, 0, 320, 240);
  return (
    <div ref={box} className="relative aspect-[4/3] bg-[#f6f1e7] grid place-items-center overflow-hidden">
      {item.film && drawing?.sha === item.film ? (
        <>
          <img ref={picture} src={drawing.address} alt={`${title}, ${item.drawn === 'library' ? 'an example ' : ''}drawn from above`} width="320" height="240" onLoad={freeze} className="w-full h-full" />
          <canvas ref={still} width="320" height="240" aria-hidden="true" className={`absolute inset-0 w-full h-full ${moving ? 'hidden' : ''}`} />
        </>
      ) : <span className="px-4 text-center text-sm text-[#6b6253]">{item.film ? 'Loading…' : item.drawn === 'soon' ? 'Towbot is drawing this one' : 'No drawing of this one'}</span>}
    </div>
  );
}

// From a whole job down to a single move: tasks are built from skills, and skills from primitives.
const KINDS = [
  ['task', 'General tasks', ['Whole jobs that somebody asks for, from start to finish, such as going once round a table. A task puts general skills in the right order.']],
  ['skill', 'General skills', [
    'The step between primitives and tasks. A skill is one ability that helps in many situations, in any room and with any object.',
    ['What they are for', 'Situations that come up again and again. Two examples of what belongs here: looking all the way round when it is stuck or unsure where to go, and driving around an obstacle. Tasks use them, so no task has to solve the same problem anew.'],
    ['How they are made', 'A skill combines a few primitives and checks the result on the way. Whatever differs from one time to the next, such as the object or the distance, is a setting. Some were written for Towbot. Others it wrote itself and saved because they worked: those say “Learned by itself”.'],
  ]],
  ['primitive', 'General primitives', ['Single moves and readings, such as driving straight, turning or reading the LiDAR. They are built in, and every skill is made of them. The numbers count how often they were used, not anything Towbot learned.']],
];
const upper = (words) => words.charAt(0).toUpperCase() + words.slice(1);
const titleOf = (name) => upper(name.replace(/-/g, ' '));
const shortDay = (seconds) => new Date(seconds * 1000).toLocaleDateString([], { month: 'short', day: 'numeric' });

/** "direction: cw|ccw" for people. */
function optionOf({ name, type }) {
  const values = type.includes('|') ? type.split('|').map((v) => ({ cw: 'clockwise', ccw: 'counterclockwise' }[v] || v)).join(' or ') : /^[\d.]+-[\d.]+$/.test(type) ? type.replace('-', ' to ') : '';
  return `${({ obj: 'object' }[name] || name).replace(/_/g, ' ')}${values && `: ${values}`}`;
}

function Known({ item, moving, tick }) {
  const title = titleOf(item.name), { seconds, metres } = item.best;
  const facts = [
    item.layer === 'primitive' ? item.runs > 0 && `Used ${many(item.runs, 'time')}` : item.tries > item.runs ? `Worked ${item.runs} of ${item.tries} times` : item.runs && `${item.tries ? 'Worked' : 'Done'} ${many(item.runs, 'time')}`,
    item.rooms > 0 && `in ${many(item.rooms, 'room')}`,
    item.last && `last on ${shortDay(item.last)}`,
  ].filter(Boolean).join(', ');
  const typical = [seconds > 0 && `${Math.round(seconds)} s`, metres > 0 && `${metres.toFixed(1)} m`].filter(Boolean).join(', ');
  return (
    <li className={`${CARD} overflow-hidden flex flex-col ${item.film || item.drawn ? '' : 'self-start'}`}>
      {(item.film || item.drawn) && <Film item={item} title={title} moving={moving} tick={tick} />}
      <div className="p-4 flex-1 flex flex-col gap-2">
        <div className="flex flex-wrap items-start gap-2">
          <h3 className="font-semibold mr-auto break-words min-w-0">{title}</h3>
          {item.learned && <Badge tone="good">Learned by itself</Badge>}
        </div>
        {item.about && <p className="text-sm text-slate-700 dark:text-slate-300 break-words">{upper(item.about)}</p>}
        {item.params.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className={SOFT}>Can change</span>
            {item.params.map((param) => <span key={param.name} className="rounded-md bg-slate-100 dark:bg-slate-800 px-2 py-1 break-words min-w-0">{optionOf(param)}</span>)}
          </div>
        )}
        <p className={`mt-auto pt-1 text-sm ${SOFT}`}>
          {facts}{typical && <span className="block">Best way so far: {typical}</span>}
          {item.drawn === 'run' && item.when && <span className="block">Drawn from its run on {shortDay(item.when)}</span>}
          {item.drawn === 'library' && <span className="block">The drawing is an example, not a real run</span>}
        </p>
        {item.warning && <p className="text-sm text-amber-800 dark:text-amber-300">Careful: {item.warning}</p>}
      </div>
    </li>
  );
}

const Nothing = ({ children }) => <p className={`rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-6 text-center text-sm ${SOFT}`}>{children}</p>;

/** A note about something that went wrong, as one that can be shown and forgotten like a lesson. */
const learned = ({ lesson, activity, room, cause, change, times, solved }) => ({
  lesson, text: `${activity.replaceAll('-', ' ')}: ${cause}. ${solved ? 'What helped' : 'Next time'}: ${change}.`,
  note: [room, solved ? 'Solved' : times > 1 && `Went wrong ${times} times`].filter(Boolean).join(' · '),
});

/** What Towbot can do again, sorted by layer, and what holds everywhere. */
function Skills({ memory, forget }) {
  const everywhere = memory.everywhere || [], failures = (memory.failures || []).map(learned);  // an older server doesn't send them
  const [moving, setMoving] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches);
  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center gap-3">
        <div className={`mr-auto max-w-3xl text-sm ${SOFT}`}>
          <p><strong className="font-semibold text-slate-900 dark:text-white">General memory</strong>: what Towbot can do in any room, once it has worked. Tasks are built from skills, and skills from primitives.</p>
          <p>What it knows about one room is with the maps, in the Environments tab. Single runs are in the logs.</p>
        </div>
        {memory.items.some((item) => item.film) && <button type="button" onClick={() => setMoving(!moving)} className={PLAIN}>{moving ? 'Pause drawings' : 'Play drawings'}</button>}
      </div>
      {KINDS.map(([kind, name, about]) => {
        const known = memory.items.filter((item) => item.layer === kind).sort((a, b) => Boolean(b.film || b.drawn) - Boolean(a.film || a.drawn));
        return (
          <section key={kind} aria-labelledby={`memory-${kind}`}>
            <h2 id={`memory-${kind}`} className="font-semibold">{name} <span className={`font-normal ${SOFT}`}>{known.length}</span></h2>
            <div className={`mt-1 mb-3 max-w-3xl space-y-1 text-sm ${SOFT}`}>
              {about.map((part) => (typeof part === 'string' ? <p key={part}>{part}</p> : <p key={part[0]}><strong className="font-semibold text-slate-700 dark:text-slate-200">{part[0]}:</strong> {part[1]}</p>))}
            </div>
            {known.length ? (
              <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {known.map((item) => <Known key={item.name} item={item} moving={moving} tick={memory} />)}
              </ul>
            ) : <Nothing>{memory.updated ? 'None yet' : 'Towbot has not sent its memory yet'}</Nothing>}
          </section>
        );
      })}
      {everywhere.length > 0 && (
        <section aria-labelledby="memory-everywhere" className="max-w-3xl">
          <h2 id="memory-everywhere" className="font-semibold">What holds everywhere <span className={`font-normal ${SOFT}`}>{everywhere.length}</span></h2>
          <p className={`mt-1 text-sm ${SOFT}`}>What people have taught Towbot that is true in every room, so that it doesn’t have to ask again.</p>
          <Lessons lessons={everywhere} forget={forget} />
        </section>
      )}
      {failures.length > 0 && (
        <section aria-labelledby="memory-failures" className="max-w-3xl">
          <h2 id="memory-failures" className="font-semibold">Learned from failure <span className={`font-normal ${SOFT}`}>{failures.length}</span></h2>
          <p className={`mt-1 text-sm ${SOFT}`}>What went wrong, the likely cause, and what Towbot does differently the next time it tries the same thing.</p>
          <Lessons lessons={failures} forget={forget} />
        </section>
      )}
    </div>
  );
}

/** What Towbot remembers. The robot sends it by itself. */
function Memory({ memory, problem, forget }) {
  return (
    <div className="h-full overflow-auto">
      <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6">
        {memory?.updated && <p className={`text-sm ${SOFT}`}>Updated {new Date(memory.updated).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>}
        {problem && <p role="alert" className="text-sm text-red-600 dark:text-red-400">{problem}</p>}
        {!memory && !problem && <p className={`text-sm ${SOFT}`}>Loading…</p>}
        {memory && <Skills memory={memory} forget={forget} />}
      </div>
    </div>
  );
}

/** Headings, lists, quotes and bold, which is all that the reports use. Everything becomes text, never HTML. */
function Markdown({ text }) {
  const words = (line) => line.split(/(\*\*[^*]+\*\*)/).map((part, i) => (/^\*\*[^*]+\*\*$/.test(part) ? <strong key={i} className="font-semibold text-slate-900 dark:text-white">{part.slice(2, -2)}</strong> : part));
  return (
    <div className="px-4 sm:px-6 py-5 text-[15px] leading-relaxed text-slate-700 dark:text-slate-300">
      {text.split('\n').map((line, i) => {
        const heading = line.match(/^(#{1,4}) (.*)/), item = line.match(/^(\s*)(?:[-*]|\d+\.) (.*)/), quote = line.match(/^> ?(.*)/);
        if (heading) {
          return heading[1].length === 1 ? <h2 key={i} className="text-xl font-semibold mb-1 text-slate-900 dark:text-white">{words(heading[2])}</h2>
            : <h3 key={i} className={`font-semibold mt-8 pt-6 mb-3 border-t ${LINE} text-slate-900 dark:text-white`}>{words(heading[2])}</h3>;
        }
        if (quote) return <p key={i} className="px-3.5 py-2 bg-slate-100 dark:bg-slate-800 rounded-lg break-words">{words(quote[1])}</p>;
        if (item) return <p key={i} className="flex gap-2 mb-1" style={{ paddingLeft: `${item[1].length / 2 + 0.25}rem` }}><span aria-hidden="true">•</span><span className="min-w-0 break-words">{words(item[2])}</span></p>;
        return line.trim() ? <p key={i} className="mt-3 mb-1.5 break-words">{words(line)}</p> : null;
      })}
    </div>
  );
}
