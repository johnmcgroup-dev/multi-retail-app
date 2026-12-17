import { useEffect, useRef, useState } from 'react';
import { describeCameraProblem } from '../scanner/cameraProblems';

// Take a photo with a PC webcam (or any camera the browser can open): live
// preview, then Capture. On a phone the picker uses the phone's own camera app
// instead, which does not need any of this.
export default function WebcamCapture({ onCapture, onClose }) {
  const videoRef = useRef(null);
  const streamRef = useRef(null);
  const [status, setStatus] = useState('starting'); // starting | ready | error
  const [problem, setProblem] = useState('');

  useEffect(() => {
    let cancelled = false;
    function fail(err) {
      if (cancelled) return;
      setProblem(describeCameraProblem(err));
      setStatus('error');
    }
    async function start() {
      if (!window.isSecureContext) return fail('insecure');
      if (!navigator.mediaDevices?.getUserMedia) return fail('unsupported');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } },
          audio: false,
        });
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        setStatus('ready');
      } catch (err) {
        fail(err);
      }
    }
    start();
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop()); // always release the camera
    };
  }, []);

  function snap() {
    const video = videoRef.current;
    if (!video?.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext('2d').drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (blob) onCapture(new File([blob], 'photo.jpg', { type: 'image/jpeg' }));
    }, 'image/jpeg', 0.9);
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal camera-modal" onClick={(e) => e.stopPropagation()}>
        <h3>Take a photo</h3>
        {status === 'error' ? (
          <p className="modal-error">{problem}</p>
        ) : (
          <>
            <video ref={videoRef} className="camera-video" muted playsInline />
            {status === 'starting' && <p className="modal-hint">Starting the camera…</p>}
          </>
        )}
        <div className="modal-actions">
          <button type="button" className="small-btn secondary" onClick={onClose}>Cancel</button>
          {status === 'ready' && <button type="button" className="small-btn" onClick={snap}>Capture</button>}
        </div>
      </div>
    </div>
  );
}
