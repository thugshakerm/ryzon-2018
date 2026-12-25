const TABLET_SIDE = 600;
const KEYBOARD_MIN = 100;
const TRIES = 'app-tries';
const MAX_TRIES = 2;

export const isPhone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < TABLET_SIDE;

function tries(value) {
  try {
    if (value === undefined) return Number(localStorage.getItem(TRIES) ?? 0);
    if (value) localStorage.setItem(TRIES, String(value));
    else localStorage.removeItem(TRIES);
  } catch {
    return 0;
  }
  return value;
}

export function startAllowed() {
  const count = tries();
  if (count >= MAX_TRIES) {
    tries(0);
    return false;
  }
  tries(count + 1);
  return true;
}

export const startWorked = () => tries(0);

export async function holdLandscape(on) {
  try {
    if (on) {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
      await screen.orientation.lock('landscape');
    } else {
      screen.orientation.unlock();
      if (document.fullscreenElement) await document.exitFullscreen();
    }
  } catch {
    return false;
  }
  return true;
}

export function watchKeyboard(send) {
  const view = window.visualViewport;
  if (!view) return;
  let shown = 0;
  const check = () => {
    const height = Math.round(innerHeight - view.height * view.scale);
    const next = height > KEYBOARD_MIN ? height : 0;
    if (next === shown) return;
    shown = next;
    send({ kind: 'keyboard', visible: next > 0, top: innerHeight - next, width: innerWidth, height: next });
    if (next) scrollTo(0, 0);
  };
  view.addEventListener('resize', check);
}
