import { useEffect, useRef, useState } from 'react';
import { createScanDebouncer, SCAN_FORMATS } from '../../db/scanner';
import { describeCameraProblem } from './cameraProblems';

// A phone or webcam as the scanner, for when a handheld scanner is missing or
// broken. Reads barcodes AND QR codes. `continuous` keeps the camera open for
// scanning item after item; otherwise it closes after the first code.
// `feedback` ({ ok, text }) is shown over the camera, since the page behind it is hidden.
export default function CameraScanner({ onCode, onClose, feedback = null, continuous = true, title = 'Scan with camera' }) {
  const videoRef = useRef(null);
  const [status, setStatus] = useState('starting'); // starting | scanning | error
  const [problem, setProblem] = useState('');
  const onCodeRef = useRef(onCode);
  const onCloseRef = useRef(onClose);
  onCodeRef.current = onCode;
  onCloseRef.current = onClose;

  useEffect(() => {
    let controls = null;
    let cancelled = false;
    const debouncer = createScanDebouncer();

    function fail(err) {
      if (cancelled) return;
      setProblem(describeCameraProblem(err));
      setStatus('error');
    }

    async function start() {
      if (!window.isSecureContext) return fail('insecure');
      if (!navigator.mediaDevices?.getUserMedia) return fail('unsupported');
      try {
        // Loaded only now, so the (large) decoder is not part of the normal app download.
        const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
          import('@zxing/browser'),
          import('@zxing/library'),
        ]);
        const hints = new Map();
        hints.set(DecodeHintType.POSSIBLE_FORMATS, SCAN_FORMATS.map((name) => BarcodeFormat[name]));
        hints.set(DecodeHintType.TRY_HARDER, true);
        const reader = new BrowserMultiFormatReader(hints, { delayBetweenScanAttempts: 150, delayBetweenScanSuccess: 300 });
        const started = await reader.decodeFromConstraints(
          { video: { facingMode: { ideal: 'environment' } } }, // the back camera on a phone
          videoRef.current,
          (result) => {
            if (!result) return; // most frames contain no code
            const code = result.getText();
            if (!debouncer.accept(code)) return; // the same item still in view
            navigator.vibrate?.(60);
            onCodeRef.current(code);
            if (!continuous) onCloseRef.current?.();
          }
        );
        if (cancelled) started.stop();
        else { controls = started; setStatus('scanning'); }
      } catch (err) {
        fail(err);
      }
    }
    start();

    return () => {
      cancelled = true;
      controls?.stop(); // always release the camera
    };
  }, [continuous]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal camera-modal" onClick={(e) => e.stopPropagation()}>
        <h3>{title}</h3>
        {status === 'error' ? (
          <p className="modal-error">{problem}</p>
        ) : (
          <>
            <video ref={videoRef} className="camera-video" muted playsInline />
            <p className="modal-hint">
              {status === 'starting'
                ? 'Starting the camera…'
                : 'Point the camera at a barcode or QR code. To count another of the same item, move it away and bring it back.'}
            </p>
          </>
        )}
        {feedback && <p className={feedback.ok ? 'saved-msg scan-msg' : 'modal-error scan-msg'}>{feedback.text}</p>}
        <div className="modal-actions">
          <button type="button" className="small-btn" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  );
}
