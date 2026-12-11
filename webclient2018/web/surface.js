export function createSurface(size) {
  let canvas = null;
  const view = new Int32Array(size);
  const width = () => Math.max(1, Atomics.load(view, 0));
  const height = () => Math.max(1, Atomics.load(view, 1));
  return {
    getCanvas() {
      if (!canvas) canvas = new OffscreenCanvas(width(), height());
      return canvas;
    },
    onFrame() {
      if (!canvas) return;
      const bitmap = canvas.transferToImageBitmap();
      postMessage({ op: 'frame', bitmap }, [bitmap]);
      const w = width();
      const h = height();
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    },
  };
}
