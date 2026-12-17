import { useEffect, useState } from 'react';
import { getImage } from '../../db/images';

// One browser address per picture for the whole session, so a list of 100
// products does not rebuild 100 addresses on every screen change.
const urlCache = new Map();
const inflight = new Map();

async function loadUrl(imageId) {
  if (urlCache.has(imageId)) return urlCache.get(imageId);
  if (!inflight.has(imageId)) {
    inflight.set(imageId, (async () => {
      const img = await getImage(imageId);
      if (!img) return null;
      const url = URL.createObjectURL(new Blob([img.data], { type: img.mime }));
      urlCache.set(imageId, url);
      return url;
    })().finally(() => inflight.delete(imageId)));
  }
  return inflight.get(imageId);
}

export function forgetImageUrl(imageId) {
  const url = urlCache.get(imageId);
  if (url) { URL.revokeObjectURL(url); urlCache.delete(imageId); }
}

// Called on logout / switching business, so one business's pictures are never
// kept around for the next person at the same screen.
export function clearImageCache() {
  for (const url of urlCache.values()) URL.revokeObjectURL(url);
  urlCache.clear();
}

export function useImageUrl(imageId) {
  const [url, setUrl] = useState(imageId ? urlCache.get(imageId) || null : null);
  useEffect(() => {
    let live = true;
    if (!imageId) { setUrl(null); return undefined; }
    loadUrl(imageId).then((u) => { if (live) setUrl(u); });
    return () => { live = false; };
  }, [imageId]);
  return url;
}

// A square picture, or the first letter of `label` when there is none.
export default function ImageThumb({ imageId, size = 40, label = '' }) {
  const url = useImageUrl(imageId);
  if (url) return <img className="img-thumb" src={url} alt={label} width={size} height={size} style={{ width: size, height: size }} />;
  return (
    <span className="img-thumb-placeholder" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }} aria-hidden="true">
      {(label || '?').trim().charAt(0).toUpperCase() || '?'}
    </span>
  );
}
