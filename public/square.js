// Crops the picture to a square PNG in the browser, so whatever was chosen is small and safe to host.
export async function square(file) {
  if (file.size > 8 * 1024 * 1024) throw new Error('That image is too large (8 MB at most).');
  const bitmap = await createImageBitmap(file).catch(() => { throw new Error('That file could not be read as an image.'); });
  const side = Math.min(bitmap.width, bitmap.height);
  if (side < 64) throw new Error('That image is too small (64 pixels at least).');
  for (const size of [400, 256, 160]) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d').drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, size, size);
    const url = c.toDataURL('image/png');
    if (url.length < 500000) return url;
  }
  throw new Error('That image is too detailed. Try a simpler one.');
}
