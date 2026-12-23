const TAP_MS = 300;
const SLOP = 10;

export function createTouch(target, send) {
  const touches = new Map();
  let pan = null;
  let pinch = null;

  const point = (t) => {
    const r = target.getBoundingClientRect();
    return { x: t.clientX - r.left, y: t.clientY - r.top };
  };
  const freeId = () => {
    const used = new Set([...touches.values()].map((t) => t.id));
    let id = 0;
    while (used.has(id)) id++;
    return id;
  };
  const pass = (t, state) => send({ kind: 'touch', id: t.id, x: t.x, y: t.y, state, width: innerWidth, height: innerHeight });
  const sendPan = (state) => send({ kind: 'pan', state, x: pan.x, y: pan.y, dx: pan.x - pan.startX, dy: pan.y - pan.startY });
  const sendPinch = (state) => {
    const { a, b } = pinch;
    send({ kind: 'pinch', state, scale: Math.hypot(a.x - b.x, a.y - b.y) / pinch.distance, x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  };
  const endPan = () => {
    if (pan) sendPan(2);
    pan = null;
  };
  const endPinch = () => {
    if (pinch?.active) sendPinch(2);
    pinch = null;
  };

  function start(e) {
    e.preventDefault();
    for (const c of e.changedTouches) {
      const p = point(c);
      const t = { id: freeId(), ...p, startX: p.x, startY: p.y, at: e.timeStamp, moved: touches.size > 0 };
      for (const other of touches.values()) other.moved = true;
      touches.set(c.identifier, t);
      pass(t, 0);
    }
    if (touches.size === 2) {
      endPan();
      const [a, b] = touches.values();
      pinch = { a, b, distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)), active: false };
    } else if (touches.size > 2) endPinch();
  }

  function move(e) {
    e.preventDefault();
    for (const c of e.changedTouches) {
      const t = touches.get(c.identifier);
      if (!t) continue;
      Object.assign(t, point(c));
      const far = Math.hypot(t.x - t.startX, t.y - t.startY) > SLOP;
      if (far) t.moved = true;
      pass(t, 1);
      if (touches.size === 1 && far) {
        const state = pan ? 1 : 0;
        pan = t;
        sendPan(state);
      }
    }
    if (pinch) {
      sendPinch(pinch.active ? 1 : 0);
      pinch.active = true;
    }
  }

  function end(e) {
    e.preventDefault();
    for (const c of e.changedTouches) {
      const t = touches.get(c.identifier);
      if (!t) continue;
      Object.assign(t, point(c));
      if (pinch && (pinch.a === t || pinch.b === t)) endPinch();
      if (pan === t) endPan();
      touches.delete(c.identifier);
      pass(t, 2);
      if (e.type === 'touchend' && !t.moved && e.timeStamp - t.at < TAP_MS) send({ kind: 'tap', x: t.x, y: t.y });
    }
  }

  target.addEventListener('touchstart', start, { passive: false });
  target.addEventListener('touchmove', move, { passive: false });
  target.addEventListener('touchend', end, { passive: false });
  target.addEventListener('touchcancel', end, { passive: false });
}
