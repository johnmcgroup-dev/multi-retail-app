import { useRef, useState } from 'react';
import { saveImage, deleteImage } from '../../db/images';
import { processImageFile } from './imageUtils';
import ImageThumb, { forgetImageUrl } from './ImageThumb';
import WebcamCapture from './WebcamCapture';

// Adds, changes or removes one picture. Two ways in:
//  - Upload photo: pick a file (on a phone, from the gallery or files).
//  - Take photo: on a phone, opens the phone's own camera; on a PC, opens the
//    webcam in a preview window.
// The photo is shrunk first (a phone photo of several MB becomes ~100 KB).
// `onAssign(newImageId | null)` attaches it to the product/category; if that
// fails, the just-saved picture is deleted again so nothing is left behind.
export default function ImagePicker({ imageId, onAssign, label = '', size = 120, compact = false }) {
  const fileRef = useRef(null);
  const captureRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [webcamOpen, setWebcamOpen] = useState(false);
  const touchDevice = typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: coarse)').matches;

  async function handleFile(file) {
    setError('');
    setBusy(true);
    let newId = null;
    try {
      const processed = await processImageFile(file);
      newId = await saveImage(processed);
      await onAssign(newId);
      if (imageId) forgetImageUrl(imageId);
    } catch (err) {
      if (newId) { try { await deleteImage(newId); } catch { /* nothing more to do */ } }
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRemove() {
    setError('');
    setBusy(true);
    try {
      await onAssign(null);
      if (imageId) forgetImageUrl(imageId);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const onPicked = (e) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // so choosing the same file again still triggers
    if (file) handleFile(file);
  };

  return (
    <div className={`image-picker ${compact ? 'compact' : ''}`}>
      <ImageThumb imageId={imageId} size={compact ? 40 : size} label={label} />
      <div className="image-picker-actions">
        <button type="button" className="small-btn secondary" disabled={busy} onClick={() => fileRef.current?.click()}>
          {busy ? 'Saving…' : imageId ? 'Change photo' : 'Upload photo'}
        </button>
        <button
          type="button" className="small-btn secondary" disabled={busy}
          onClick={() => (touchDevice ? captureRef.current?.click() : setWebcamOpen(true))}
        >
          Take photo
        </button>
        {imageId && (
          <button type="button" className="link-btn danger" disabled={busy} onClick={handleRemove}>Remove</button>
        )}
        {error && <span className="modal-error image-picker-error">{error}</span>}
      </div>
      <input ref={fileRef} type="file" accept="image/*" hidden onChange={onPicked} />
      <input ref={captureRef} type="file" accept="image/*" capture="environment" hidden onChange={onPicked} />
      {webcamOpen && (
        <WebcamCapture onClose={() => setWebcamOpen(false)} onCapture={(file) => { setWebcamOpen(false); handleFile(file); }} />
      )}
    </div>
  );
}
