// Records the video canvas (and the move sounds) into a file.
// No screen sharing: the page makes the video by itself.

const TYPES = [
  'video/mp4;codecs=avc1.640028,mp4a.40.2',
  'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function startRecording(canvas, audioTrack, { fileName = 'chess-video' } = {}) {
  if (!canvas.captureStream || !window.MediaRecorder) {
    throw new Error('This browser cannot make videos. Use Chrome or Edge on a computer.');
  }
  const stream = canvas.captureStream(60);
  if (audioTrack) stream.addTrack(audioTrack);

  const mimeType = TYPES.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  const recorder = new MediaRecorder(stream, { ...(mimeType ? { mimeType } : {}), videoBitsPerSecond: 12_000_000 });
  const chunks = [];
  recorder.ondataavailable = (e) => { if (e.data && e.data.size) chunks.push(e.data); };

  const handle = { mimeType, stopped: false };
  const done = new Promise((resolve, reject) => {
    recorder.onerror = (e) => reject(e.error || new Error('The recording failed.'));
    recorder.onstop = () => {
      stream.getVideoTracks().forEach((t) => t.stop()); // keep the audio track: it is reused next time
      const type = recorder.mimeType || mimeType || 'video/webm';
      const ext = type.includes('mp4') ? 'mp4' : 'webm';
      const blob = new Blob(chunks, { type });
      const url = URL.createObjectURL(blob);
      const name = `${fileName}.${ext}`;
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      resolve({ url, name, ext, size: blob.size });
    };
  });

  handle.stop = () => {
    if (!handle.stopped) {
      handle.stopped = true;
      if (recorder.state !== 'inactive') recorder.stop();
    }
    return done;
  };
  recorder.start(250);
  return handle;
}
