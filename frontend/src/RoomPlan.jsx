import { useId, useLayoutEffect, useRef, useState } from 'react';

/** What a note is about: its colour on the plan and its name. */
export const MARKS = {
  floor: ['#d98e04', 'On the floor'],
  tight_spot: ['#e24c42', 'Tight spot'],
  landmark: ['#3a7cd6', 'Landmark'],
  user: ['#8a5cd6', 'You told it'],
};
export const labelOf = (note) => note.label || (note.text.length > 26 ? `${note.text.slice(0, 25).trimEnd()}…` : note.text);
const COLOURS = '[--paper:#f6f1e7] [--floor:#fffdf8] [--grid:#ebe4d5] [--stripe:#d9cfba] [--wall:#262a33] [--thing:#d8cbb0] [--edge:#a4946f] [--words:#4d4637] [--chip:#ffffff]'
  + ' dark:[--paper:#101824] dark:[--floor:#1c2838] dark:[--grid:#26354a] dark:[--stripe:#2e3e55] dark:[--wall:#d5deea] dark:[--thing:#3d4f68] dark:[--edge:#6c83a3] dark:[--words:#b7c4d6] dark:[--chip:#0c131d]';

/** Towbot from above, as in its other drawings: wheels, body and two eyes that look ahead. `size`: pixels in a metre. */
function Rover({ x, y, yaw, size }) {
  return (
    <g transform={`translate(${x} ${y}) rotate(${(-yaw * 180) / Math.PI}) scale(${size})`}>
      {[[-0.135, -0.335], [-0.135, 0.335], [0.135, -0.335], [0.135, 0.335]].map(([a, b]) => (
        <rect key={`${a}${b}`} x={a - 0.105} y={b - 0.058} width="0.21" height="0.115" rx="0.03" fill="#2d313a" />
      ))}
      <rect x="-0.22" y="-0.28" width="0.44" height="0.56" rx="0.09" fill="#2ba098" stroke="#18706c" strokeWidth="0.03" />
      <rect x="-0.16" y="-0.19" width="0.2" height="0.38" rx="0.06" fill="#67cbc1" />
      <circle cx="-0.02" r="0.085" fill="#2d313a" /><circle cx="-0.02" r="0.045" fill="#686e7a" />
      {[-0.12, 0.12].map((b) => <g key={b}><circle cx="0.17" cy={b} r="0.072" fill="#fff" /><circle cx="0.195" cy={b} r="0.036" fill="#262a33" /></g>)}
    </g>
  );
}

/** Where each label goes: on its thing if it fits, else beside it, else as near as there is room, and never over another one. Without room it is `over`. */
function placeLabels(marks, width, height, size) {
  const taken = [[...size, 46]];  // the length of the room is written there
  return marks.map(({ x, y, half, side, text }) => {
    const w = Math.min(text.length * 6.7 + 16, width - 4), h = 22;
    const spots = [...(2 * side > w + 12 && half > 24 ? [[x, y]] : []), [x, y + half + 15], [x, y - half - 15], [x + side + w / 2 + 6, y], [x - side - w / 2 - 6, y], [x, y], [x, y + half + 40], [x, y - half - 40]]
      .map(([a, b]) => [Math.min(Math.max(a, w / 2 + 2), width - w / 2 - 2), Math.min(Math.max(b, h / 2 + 2), height - h / 2 - 2)]);
    const free = ([a, b]) => taken.every(([c, d, v]) => Math.abs(a - c) > (w + v) / 2 + 3 || Math.abs(b - d) > h + 2);
    let at = spots.find(free);
    if (!at) {
      let near = Infinity;
      for (let b = h / 2 + 2; b <= height - h / 2 - 2; b += 6) {
        for (let a = w / 2 + 2; a <= width - w / 2 - 2; a += 6) {
          const far = Math.hypot(a - x, (b - y) * 1.5);
          if (far < near && free([a, b])) { near = far; at = [a, b]; }
        }
      }
    }
    if (!at) return { x: spots[0][0], y: spots[0][1], w, h, over: true };
    taken.push([...at, w]);
    return { x: at[0], y: at[1], w, h };
  });
}

/** The plan of a room, seen from above. `small`: only the shapes. `chosen`: the number of the note that is pointed at. */
export default function RoomPlan({ room, small = false, chosen = null, choose = () => {} }) {
  const box = useRef(null), id = useId();
  const [wide, setWide] = useState(small ? 160 : 0);
  useLayoutEffect(() => {
    if (small) return undefined;
    setWide(box.current.clientWidth);
    const watch = new ResizeObserver(([entry]) => setWide(Math.round(entry.contentRect.width)));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, [small]);

  const { plan, robot, notes } = room, [long, high] = plan.size;
  const pad = small ? 8 : 38, most = small ? 104 : 560;
  const scale = Math.max(1, Math.min((wide - 2 * pad) / long, (most - 2 * pad) / high));
  const height = small ? most : Math.round(high * scale + 2 * pad), left = (wide - long * scale) / 2, low = height - (height - high * scale) / 2;
  const X = (x) => left + x * scale, Y = (y) => low - y * scale;
  const ring = (points) => `${points.map(([x, y], n) => `${n ? 'L' : 'M'}${X(x).toFixed(1)} ${Y(y).toFixed(1)}`).join('')}Z`;
  const walls = ring(plan.outline), thick = small ? 3 : Math.max(5, 0.11 * scale), cell = plan.cell * scale;
  const seen = plan.seen.map(([x, y, w]) => `M${X(x).toFixed(1)} ${Y(y).toFixed(1)}h${(w * scale).toFixed(1)}v${(-cell).toFixed(1)}h${(-w * scale).toFixed(1)}z`).join('');
  const lines = [...Array.from({ length: Math.floor(long) }, (_, n) => `M${X(n + 1)} ${Y(0)}V${Y(high)}`), ...Array.from({ length: Math.floor(high) }, (_, n) => `M${X(0)} ${Y(n + 1)}H${X(long)}`)].join('');
  const marks = notes.map((note, n) => ({ note, n })).filter(({ note }) => note.at).map(({ note, n }) => {
    const [x, y, yaw, deep, across] = note.at, w = Math.max(deep * scale, small ? 5 : 16), h = Math.max(across * scale, small ? 5 : 16);
    return { note, n, x: X(x), y: Y(y), w, h, turn: (-yaw * 180) / Math.PI, colour: MARKS[note.kind][0], text: labelOf(note),
      side: (Math.abs(Math.cos(yaw)) * w + Math.abs(Math.sin(yaw)) * h) / 2, half: (Math.abs(Math.sin(yaw)) * w + Math.abs(Math.cos(yaw)) * h) / 2 };
  });
  const labels = small ? [] : placeLabels(marks, wide, height, [X(long / 2), Y(high) - 19]);
  const about = `Floor plan of ${room.name}, about ${long.toFixed(1)} by ${high.toFixed(1)} metres, with ${plan.things.length} obstacles`
    + `${marks.length ? ` and these notes: ${marks.map((mark) => mark.text).join(', ')}` : ''}.`;

  return (
    <div ref={box} className={`${COLOURS} bg-[var(--paper)] overflow-hidden ${small ? '' : 'h-full min-h-[12rem] flex items-center'}`}>
      {wide > 0 && (
        <svg width={wide} height={height} viewBox={`0 0 ${wide} ${height}`} className="block mx-auto" {...(small ? { 'aria-hidden': true } : { role: 'img', 'aria-label': about })}>
          <defs>
            <clipPath id={`${id}in`}><path d={walls} /></clipPath>
            <pattern id={`${id}no`} width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="var(--paper)" /><rect width="2.5" height="8" fill="var(--stripe)" /></pattern>
          </defs>
          <g clipPath={`url(#${id}in)`} className={small ? undefined : 'plan-floor'}>
            <path d={walls} fill={`url(#${id}no)`} />
            <path d={seen} fill="var(--floor)" stroke="var(--floor)" strokeWidth={2.4 * cell} />
            {!small && <path d={lines} stroke="var(--grid)" fill="none" />}
          </g>
          {plan.things.map((shape) => <path key={shape.join()} d={ring(shape)} fill="var(--thing)" stroke="var(--edge)" strokeWidth={small ? 1 : 1.5} strokeLinejoin="round" />)}
          <path d={walls} pathLength="1" fill="none" stroke="var(--wall)" strokeWidth={thick} strokeLinejoin="miter" className={small ? undefined : 'plan-walls'} />
          {plan.openings.map(([a, b, c, d]) => <line key={`${a} ${b} ${c}`} x1={X(a)} y1={Y(b)} x2={X(c)} y2={Y(d)} stroke="var(--floor)" strokeWidth={thick + 1.5} />)}
          {marks.map((mark) => (
            <g key={mark.n} onMouseEnter={() => choose(mark.n)} onMouseLeave={() => choose(null)} onClick={() => choose(mark.n)} opacity={chosen === null || chosen === mark.n ? 1 : 0.35}>
              <rect x={-mark.w / 2} y={-mark.h / 2} width={mark.w} height={mark.h} rx={small ? 1.5 : 5} transform={`translate(${mark.x} ${mark.y}) rotate(${mark.turn})`}
                fill={mark.colour} fillOpacity={chosen === mark.n ? 0.5 : 0.28} stroke={mark.colour} strokeWidth={small ? 1 : chosen === mark.n ? 3 : 2} strokeDasharray={mark.note.sure || small ? undefined : '5 4'} />
            </g>
          ))}
          {robot && <Rover x={X(robot[0])} y={Y(robot[1])} yaw={robot[2]} size={Math.max(scale, small ? 20 : 34)} />}
          {labels.map(({ x, y, w, h, over }, k) => {
            const mark = marks[k];
            return (!over || chosen === mark.n) && (
              <g key={mark.n} onMouseEnter={() => choose(mark.n)} onMouseLeave={() => choose(null)} onClick={() => choose(mark.n)} opacity={chosen === null || chosen === mark.n ? 1 : 0.35} className="cursor-default">
                <rect x={x - w / 2} y={y - h / 2} width={w} height={h} rx="6" fill="var(--chip)" stroke={mark.colour} strokeWidth="1.5" />
                <text x={x} y={y + 4.2} textAnchor="middle" fontSize="12" fontWeight="600" fill="var(--words)">{mark.text}</text>
              </g>
            );
          })}
          {!small && (
            <g fill="var(--words)" fontSize="12" textAnchor="middle">
              <text x={X(long / 2)} y={Y(high) - 15}>{long.toFixed(1)} m</text>
              <text transform={`translate(${X(0) - 15} ${Y(high / 2)}) rotate(-90)`}>{high.toFixed(1)} m</text>
            </g>
          )}
        </svg>
      )}
    </div>
  );
}
