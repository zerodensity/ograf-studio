export const PLAYOUT_IMAGE_FILE_ACCEPT = 'image/*,.svg';

const playoutImageMimeByExtension = {
  avif: 'image/avif',
  bmp: 'image/bmp',
  gif: 'image/gif',
  ico: 'image/x-icon',
  jpeg: 'image/jpeg',
  jpg: 'image/jpeg',
  png: 'image/png',
  svg: 'image/svg+xml',
  webp: 'image/webp',
};

/** Read and decode before returning a value that can be delivered to playout. */
export async function readPlayoutImageFile(
  file,
  document,
  { signal, maxDataBytes, makeObjectUrl } = {},
) {
  signal?.throwIfAborted();
  const view = document.defaultView;
  if (!view) throw new Error('The image picker window closed.');
  const extension = file.name.split('.').at(-1)?.toLowerCase();
  const type = /^image\/[a-z\d.+-]+$/i.test(file.type)
    ? file.type.toLowerCase()
    : Object.hasOwn(playoutImageMimeByExtension, extension)
      ? playoutImageMimeByExtension[extension]
      : undefined;
  if (!file.size || !type) throw new Error('Choose a supported image file.');
  const prefix = `data:${type};base64,`;
  if (
    !makeObjectUrl &&
    maxDataBytes !== undefined &&
    prefix.length + 4 * Math.ceil(file.size / 3) > maxDataBytes
  )
    throw new Error(
      'This image exceeds the playout connection’s data limit. Choose a smaller file.',
    );

  const blob = file.type === type ? file : file.slice(0, file.size, type);
  const value = makeObjectUrl
    ? makeObjectUrl(blob)
    : await new Promise((resolve, reject) => {
        const reader = new view.FileReader();
        const abort = () => reader.abort();
        signal?.addEventListener('abort', abort, { once: true });
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('The image file could not be read.'));
        reader.onabort = () =>
          reject(signal?.reason ?? new DOMException('Image selection cancelled.', 'AbortError'));
        reader.onloadend = () => signal?.removeEventListener('abort', abort);
        reader.readAsDataURL(blob);
      });

  signal?.throwIfAborted();
  const image = document.createElement('img');
  await new Promise((resolve, reject) => {
    const finish = (error) => {
      signal?.removeEventListener('abort', abort);
      image.onload = null;
      image.onerror = null;
      if (error) {
        image.removeAttribute('src');
        reject(error);
      } else resolve();
    };
    const abort = () => finish(signal.reason);
    const invalid = () => finish(new Error('The browser could not decode this image.'));
    signal?.addEventListener('abort', abort, { once: true });
    image.onerror = invalid;
    image.onload = () => {
      if (!image.naturalWidth || !image.naturalHeight) {
        invalid();
        return;
      }
      if (typeof image.decode === 'function') void image.decode().then(() => finish(), invalid);
      else finish();
    };
    image.src = value;
  });
  signal?.throwIfAborted();
  return { value, name: file.name };
}
