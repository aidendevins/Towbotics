import { useRef, useState } from 'react';

// What people have taught Towbot (services/lessons.py in the towbot repository): for a room in the Environments tab, for every room in the Memory tab.
const SOFT = 'text-slate-500 dark:text-slate-400';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600';
const LINK = `font-semibold hover:underline disabled:opacity-40 ${FOCUS}`;

/** What the website knows, without the lessons that were forgotten on this page: a list that was read just before still has them. */
export function without(memory, gone) {
  if (!memory || !gone.length) return memory;
  const left = (all) => (all || []).filter((one) => !gone.includes(one.lesson));
  return { ...memory, everywhere: left(memory.everywhere), failures: left(memory.failures), rooms: memory.rooms?.map((room) => ({ ...room, notes: left(room.notes) })) };
}

/** Why it didn't work, in words for people. */
export const whyNot = (error) => (!error.status ? 'No answer from the website. Try again.' : error.status === 500 ? 'Towbot could not forget this. Try again.' : error.message);

function Lesson({ one, forget }) {
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), clicked = useRef(false);
  const turn = (on) => { clicked.current = true; setAsking(on); setProblem(''); };
  // The focus goes to the button that a click brings. One that is only back after a lost connection must not take it from where somebody types.
  const focus = (button) => { if (button && clicked.current) { clicked.current = false; button.focus(); } };
  const go = async () => {
    setBusy(true);
    setProblem('');
    try { await forget(one.lesson); } catch (error) { setProblem(whyNot(error)); setBusy(false); }  // else it is gone from the list, and so is this
  };
  return (
    <li className="text-sm">
      <p className="text-slate-700 dark:text-slate-300 break-words">{one.text.charAt(0).toUpperCase() + one.text.slice(1)}</p>
      <p className={`mt-0.5 text-xs flex flex-wrap gap-x-3 gap-y-1 ${SOFT}`}>
        {one.note && <span>{one.note}</span>}
        {one.kind === 'tight_spot' && <span>For one spot in this room</span>}
        {forget && !asking && <button type="button" ref={focus} onClick={() => turn(true)} className={LINK}>Forget this</button>}
        {forget && asking && (
          <>
            <span>Forget this for good? Then Towbot may ask about it again.</span>
            <button type="button" disabled={busy} onClick={go} className={`${LINK} text-red-600 dark:text-red-400`}>{busy ? 'Forgetting…' : 'Yes, forget it'}</button>
            <button type="button" ref={focus} disabled={busy} onClick={() => turn(false)} className={LINK}>Keep it</button>
          </>
        )}
      </p>
      {problem && <p role="alert" className="mt-1 text-red-600 dark:text-red-400">{problem}</p>}
    </li>
  );
}

/** lessons: [{lesson, text, kind}]. forget(id) has the robot forget one; null while that isn't possible. */
export default function Lessons({ lessons, forget }) {
  return (
    <>
      <ul className="mt-3 space-y-3">{lessons.map((one) => <Lesson key={one.lesson} one={one} forget={forget} />)}</ul>
      {!forget && <p className={`mt-3 text-xs ${SOFT}`}>To forget one, Towbot must be online and control unlocked under Live.</p>}
    </>
  );
}
