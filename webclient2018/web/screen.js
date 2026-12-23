export function createScreen(canvas) {
  const context = canvas.getContext('2d', { alpha: false });
  let image = null;
  canvas.style.transform = 'scaleY(-1)';
  return {
    show({ width, height, buffer }) {
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      if (!image || image.width !== width || image.height !== height) image = context.createImageData(width, height);
      image.data.set(new Uint8Array(buffer, 4));
      Atomics.store(new Int32Array(buffer, 0, 1), 0, 0);
      context.putImageData(image, 0, 0);
    },
  };
}
