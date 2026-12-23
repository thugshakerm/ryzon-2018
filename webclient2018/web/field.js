const TEXT_SCALE = 0.795;
const TOP_BAR = 36;

export function createField(el, canvas, { send, onFocus }) {
  let multiline = false;

  function place(box) {
    if (!box) return;
    Object.assign(el.style, {
      left: `${box.x}px`,
      top: `${box.y + TOP_BAR}px`,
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

  const pass = (enter) => send({ kind: 'text', text: el.value, enter, cursor: [...el.value.slice(0, el.selectionStart)].length });

  el.addEventListener('input', () => {
    const enter = !multiline && el.value.includes('\n');
    if (enter) el.value = el.value.replaceAll('\n', '');
    pass(enter);
    if (enter) hide();
  });
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    e.preventDefault();
    send({ kind: 'release' });
    hide();
  });

  return (m) => {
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
}
