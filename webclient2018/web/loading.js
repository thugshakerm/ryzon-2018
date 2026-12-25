const TEXT_SCALE = 0.795;
const TURN_SECONDS = 2;
const CLOSE_AFTER_MS = 5000;
const FADE_MS = 1000 / 1.8;
const LOOK_EVERY_MS = 80;
const SETTLE_MS = 150;
const BACKGROUND = 45;
const NEAR = 8;
const PARTS = { icon: 'place-icon', name: 'place-name', creator: 'place-creator', message: 'ui-message', spinner: 'spinner', close: 'loading-close', error: 'loading-error' };

const turn = (t) => (t < 0.5 ? 4 * t ** 3 : 0.5 * ((2 * t - 2) ** 3 + 2) + 1);

export function createLoading(el, onClose) {
  const part = Object.fromEntries(Object.entries(PARTS).map(([key, id]) => [key, document.getElementById(id)]));
  let started = performance.now();
  let gone = false;
  let watching = false;
  let fading = 0;

  function fit(node, width, height) {
    node.style.width = `${width}px`;
    node.style.height = `${height}px`;
    const text = node.firstElementChild;
    for (let size = height; size > 6; size -= size > 30 ? 2 : 1) {
      text.style.fontSize = `${size * TEXT_SCALE}px`;
      text.style.lineHeight = `${size}px`;
      if (text.scrollWidth <= Math.ceil(width) && text.offsetHeight <= height) return;
    }
  }

  function layout() {
    if (gone) return;
    const [vw, vh] = [innerWidth, innerHeight];
    const ratio = vw < vh ? 2 / 3 : 3 / 2;
    const width = Math.min(0.75 * vw, vh * ratio);
    const picture = Math.min(width, 400, (width / ratio) * (16 / 9));
    part.icon.style.width = `${picture}px`;
    part.icon.style.height = `${(picture * 9) / 16}px`;
    fit(part.name, width, 80);
    fit(part.creator, width, 30);
    fit(part.message, width, 25);
    const spinner = Math.min(0.15 * vw, 0.15 * vh, 100);
    part.spinner.style.width = `${spinner}px`;
    part.spinner.style.height = `${spinner}px`;
  }

  function frame() {
    if (gone) return;
    const t = ((Date.now() / 1000) % TURN_SECONDS) / TURN_SECONDS;
    part.spinner.style.transform = `rotate(${turn(t) * 360}deg)`;
    if (performance.now() - started > CLOSE_AFTER_MS) part.close.classList.add('shown');
    requestAnimationFrame(frame);
  }

  function write(node, text) {
    if (node.firstElementChild.textContent === text) return;
    node.firstElementChild.textContent = text;
    layout();
  }

  function finish() {
    if (gone) return;
    el.style.transition = `opacity ${FADE_MS}ms linear`;
    el.style.opacity = '0';
    clearTimeout(fading);
    fading = setTimeout(() => {
      gone = true;
      el.hidden = true;
    }, FADE_MS);
  }

  function show() {
    clearTimeout(fading);
    started = performance.now();
    watching = false;
    el.style.transition = 'none';
    el.style.opacity = '1';
    el.hidden = false;
    part.error.hidden = true;
    part.close.classList.remove('shown');
    part.icon.classList.remove('shown');
    part.icon.removeAttribute('src');
    for (const key of ['name', 'creator', 'message']) part[key].firstElementChild.textContent = '';
    const stopped = gone;
    gone = false;
    layout();
    if (stopped) frame();
  }

  part.close.addEventListener('click', onClose);
  part.icon.addEventListener('load', () => part.icon.classList.add('shown'));
  addEventListener('resize', layout);
  document.fonts?.ready.then(layout);
  document.fonts?.addEventListener?.('loadingdone', layout);
  layout();
  frame();

  return {
    place({ name, creator, icon }) {
      write(part.name, name);
      write(part.creator, creator ? `By ${creator}` : '');
      part.icon.src = icon;
    },
    showing: () => !gone,
    show,
    finish,
    message: (text) => write(part.message, text),
    error(text) {
      part.error.firstElementChild.textContent = text;
      part.error.hidden = false;
      part.close.classList.add('shown');
    },
    handOver(sample) {
      if (watching) return;
      watching = true;
      const isLoading = ([r, g, b]) => r + g + b === 0 || [r, g, b].every((v) => Math.abs(v - BACKGROUND) <= NEAR);
      const look = () => {
        if (gone) return;
        const colors = sample();
        if (colors && !colors.every(isLoading)) finish();
        else setTimeout(look, LOOK_EVERY_MS);
      };
      setTimeout(look, SETTLE_MS);
    },
  };
}
