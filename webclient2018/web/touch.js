const TAP_MS = 300;
const SLOP = 10;
const WHEEL_HOLD_MS = 90;
const WHEEL_REACH = 260;
const WHEEL_UNITS = [1, 32, 400];

export function createTouch(target, send, { mouse = false } = {}) {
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
  const finger = (e, type) => ({ type, timeStamp: e.timeStamp, preventDefault() {}, changedTouches: [{ identifier: 'mouse', clientX: e.clientX, clientY: e.clientY }] });
  target.addEventListener('mousedown', (e) => {
    if (mouse() && e.button === 0 && !touches.has('mouse')) start(finger(e, 'touchstart'));
  });
  window.addEventListener('mousemove', (e) => {
    if (touches.has('mouse')) move(finger(e, 'touchmove'));
  });
  window.addEventListener('mouseup', (e) => {
    if (e.button === 0 && touches.has('mouse')) end(finger(e, 'touchend'));
  });
  let glide = null;
  const wheelFinger = (type) => ({ type, timeStamp: performance.now(), preventDefault() {}, changedTouches: [{ identifier: 'wheel', clientX: glide.x, clientY: glide.y }] });
  const letGo = () => {
    if (!glide) return;
    end(wheelFinger('touchcancel'));
    glide = null;
  };
  const step = () => {
    if (!glide) return;
    const now = performance.now();
    const [dx, dy] = [glide.dx, glide.dy].map((d) => (Math.abs(d) < 2 ? d : d * 0.35));
    if (dx || dy) {
      glide.dx -= dx;
      glide.dy -= dy;
      glide.x -= dx;
      glide.y -= dy;
      glide.moved += Math.abs(dx) + Math.abs(dy);
      glide.at = now;
      move(wheelFinger('touchmove'));
      if (glide.moved > WHEEL_REACH) {
        const { fromX, fromY, dx: restX, dy: restY } = glide;
        letGo();
        if (restX || restY) grab(fromX, fromY, restX, restY);
        return;
      }
    } else if (now - glide.at > WHEEL_HOLD_MS) return void letGo();
    requestAnimationFrame(step);
  };
  const grab = (x, y, dx, dy) => {
    glide = { x, y, fromX: x, fromY: y, dx, dy, moved: 0, at: performance.now() };
    start(wheelFinger('touchstart'));
    requestAnimationFrame(step);
  };
  target.addEventListener('wheel', (e) => {
    if (!mouse()) return;
    e.preventDefault();
    if (touches.has('mouse')) return;
    const unit = WHEEL_UNITS[e.deltaMode] ?? 1;
    const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY * unit, 0] : [e.deltaX * unit, e.deltaY * unit];
    if (glide) {
      glide.dx += dx;
      glide.dy += dy;
    } else grab(e.clientX, e.clientY, dx, dy);
  }, { passive: false });
  target.addEventListener('mousedown', letGo, { capture: true });
  window.addEventListener('blur', (e) => {
    const t = touches.get('mouse');
    if (t) end({ ...finger(e, 'touchcancel'), changedTouches: [{ identifier: 'mouse', clientX: t.x, clientY: t.y }] });
  });
}
