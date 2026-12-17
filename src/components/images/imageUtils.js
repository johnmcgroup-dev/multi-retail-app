import { IMAGE_RULES, fitWithin } from '../../db/images';

const MAX_INPUT_BYTES = 25 * 1024 * 1024;

async function decode(file) {
  if (typeof createImageBitmap === 'function') {
    try { return await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { /* fall back below */ }
  }
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('unsupported')); };
    img.src = url;
  });
}

// Turns a photo (from a file, or straight from a camera) into a small JPEG that
// is ready to store: shrunk to fit 800px, upright, on a white background (so a
// transparent PNG does not turn black), and under the size limit.
export async function processImageFile(file) {
  if (!file || !file.type?.startsWith('image/')) throw new Error('Choose a picture file (JPG, PNG or WebP).');
  if (file.size > MAX_INPUT_BYTES) throw new Error('That file is too large. Choose a picture under 25 MB.');

  let source;
  try { source = await decode(file); } catch { throw new Error("This picture format isn't supported here. Use a JPG, PNG or WebP picture."); }

  const { width, height } = fitWithin(source.width || source.naturalWidth, source.height || source.naturalHeight);
  if (!width || !height) throw new Error('Could not read this picture.');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  source.close?.();

  for (const quality of [0.82, 0.65, 0.5, 0.35]) {
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (blob && blob.size <= IMAGE_RULES.MAX_BYTES) return { data: await blob.arrayBuffer(), mime: 'image/jpeg', width, height };
  }
  throw new Error('Could not shrink this picture enough. Try a different one.');
}
