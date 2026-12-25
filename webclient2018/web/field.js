const TEXT_SCALE = 0.795;
const TOP_BAR = 36;
const SENT_MS = 150;
const ROW_MARGIN = 12;

export function createField(el, canvas, { send, onFocus, inApp = () => false, onSubmit = () => {} }) {
  let multiline = false;
  let at = null;
  const topBar = () => (inApp() ? 0 : TOP_BAR);

  function place(box) {
    if (!box) return;
    at = box;
    Object.assign(el.style, {
      left: `${box.x}px`,
      top: `${box.y + topBar()}px`,
      width: `${box.width}px`,
      height: `${box.height}px`,
      fontSize: `${box.fontSize * TEXT_SCALE}px`,
      lineHeight: multiline ? `${box.fontSize}px` : `${box.height}px`,
    });
  }

  function hide() {
    if (el.hidden) return;
    el.hidden = true;
    canvas.focus({ preventScroll: true });
  }

  const cleared = () => setTimeout(() => {
    el.value = '';
  }, SENT_MS);

  const pass = (enter) => send({ kind: 'text', text: el.value, enter, cursor: [...el.value.slice(0, el.selectionStart)].length });

  el.addEventListener('input', () => {
    const enter = !multiline && el.value.includes('\n');
    if (enter) el.value = el.value.replaceAll('\n', '');
    pass(enter);
    if (enter) hide();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && inApp() && multiline && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      if (el.value.trim() && at) onSubmit(at.y + topBar() + at.height - at.fontSize * 0.6);
      cleared();
      return;
    }
    if (e.key !== 'Escape') return;
    e.preventDefault();
    send({ kind: 'release' });
    hide();
  });

  const pressed = (x, y) => {
    if (el.hidden || !at || !inApp()) return;
    const top = at.y + topBar();
    if (multiline && y >= top - ROW_MARGIN && y <= top + at.height + ROW_MARGIN && x > at.x) {
      if (x > at.x + at.width) cleared();
      return;
    }
    send({ kind: 'release' });
    hide();
  };

  const update = (m) => {
    if (m.show === false) return hide();
    if (m.show) {
      multiline = Boolean(m.box?.multiline ?? m.multiline);
      el.value = m.text;
      el.style.whiteSpace = multiline ? 'pre-wrap' : 'pre';
      el.hidden = false;
      onFocus();
    }
    place(m.box);
    if (m.show) {
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
    }
  };

  return { update, pressed };
}
