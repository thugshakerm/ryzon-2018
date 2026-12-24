const CORNERS = [[0, 2], [0, 4], [0, 6], [2, 7], [15, 2], [15, 4], [15, 6], [7, 0], [7, 1]];

export function createScreen(input) {
  let view = null;
  let context = null;
  let image = null;
  const small = new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true });
  small.imageSmoothingEnabled = false;

  function replace(width, height) {
    const next = document.createElement('canvas');
    next.className = 'view';
    next.width = width;
    next.height = height;
    view?.remove();
    input.before(next);
    view = next;
    context = null;
    image = null;
    return next;
  }

  return {
    sample() {
      if (!view) return null;
      small.drawImage(view, 0, 0, 16, 9);
      const { data } = small.getImageData(0, 0, 16, 9);
      return CORNERS.map(([x, y]) => data.subarray(4 * (y * 16 + x), 4 * (y * 16 + x) + 3));
    },
    offer(width, height) {
      return replace(width, height).transferControlToOffscreen();
    },
    show({ width, height, buffer }) {
      if (!context) {
        replace(width, height).style.transform = 'scaleY(-1)';
        context = view.getContext('2d', { alpha: false });
      }
      if (view.width !== width || view.height !== height) {
        view.width = width;
        view.height = height;
      }
      if (!image || image.width !== width || image.height !== height) image = context.createImageData(width, height);
      image.data.set(new Uint8Array(buffer, 4));
      Atomics.store(new Int32Array(buffer, 0, 1), 0, 0);
      context.putImageData(image, 0, 0);
    },
  };
}
