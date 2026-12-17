// A plain-language reason for a camera that will not start. Shared by the
// barcode scanner and the photo capture.
export function describeCameraProblem(err) {
  if (err === 'insecure') return 'The camera only works on a secure (https) page, or on localhost. Open the app through its https address on this device.';
  if (err === 'unsupported') return 'This browser cannot use a camera.';
  switch (err?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Camera permission was denied. Allow camera access for this site in your browser settings, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError': return 'No camera was found on this device.';
    case 'NotReadableError': return 'The camera is busy. Close any other app that is using it, then try again.';
    default: return `Could not start the camera${err?.message ? `: ${err.message}` : '.'}`;
  }
}
