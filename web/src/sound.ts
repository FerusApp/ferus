'use client';
/**
 * Voice in. A recording is turned into a plain WAV here in the browser, because only WAV says honestly how long it is,
 * and the price depends on that.
 */
export interface Recorder { stop: () => Promise<Uint8Array>; cancel: () => void }

export async function record(): Promise<Recorder> {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  const parts: BlobPart[] = [];
  const rec = new MediaRecorder(stream);
  rec.ondataavailable = (e) => { if (e.data.size) parts.push(e.data); };
  rec.start(250);
  const end = () => { rec.stream.getTracks().forEach((t) => t.stop()); };
  return {
    cancel: () => { if (rec.state !== 'inactive') rec.stop(); end(); },
    stop: () =>
      new Promise<Uint8Array>((ok, no) => {
        rec.onstop = () => {
          end();
          void new Blob(parts).arrayBuffer().then(toWav).then(ok, no);
        };
        if (rec.state === 'inactive') no(new Error('Nothing was recorded.'));
        else rec.stop();
      }),
  };
}

/** 16 bit WAV, one channel, 16000 a second: enough for speech and small to send. */
export async function toWav(bytes: ArrayBuffer): Promise<Uint8Array> {
  const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new Ctx();
  try {
    const sound = await ctx.decodeAudioData(bytes.slice(0));
    const rate = 16_000;
    const length = Math.max(1, Math.round((sound.duration * rate) | 0));
    const off = new OfflineAudioContext(1, length, rate);
    const node = off.createBufferSource();
    node.buffer = sound;
    node.connect(off.destination);
    node.start();
    const flat = (await off.startRendering()).getChannelData(0);
    const out = new Uint8Array(44 + flat.length * 2);
    const v = new DataView(out.buffer);
    const put = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
    put(0, 'RIFF');
    v.setUint32(4, 36 + flat.length * 2, true);
    put(8, 'WAVEfmt ');
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true);
    v.setUint16(22, 1, true);
    v.setUint32(24, rate, true);
    v.setUint32(28, rate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    put(36, 'data');
    v.setUint32(40, flat.length * 2, true);
    for (let i = 0; i < flat.length; i++) {
      const x = Math.max(-1, Math.min(1, flat[i]!));
      v.setInt16(44 + i * 2, Math.round(x < 0 ? x * 32_768 : x * 32_767), true);
    }
    return out;
  } finally { void ctx.close(); }
}

/** Pictures a person sends are made smaller first. Big ones cost more and say nothing more. */
export async function smaller(file: File, most = 1600): Promise<Uint8Array> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!/^image\//.test(file.type) || file.type === 'image/gif') return bytes;
  const picture = await createImageBitmap(new Blob([bytes as BlobPart], { type: file.type })).catch(() => null);
  if (!picture) return bytes;
  const side = Math.max(picture.width, picture.height);
  if (side <= most && bytes.length < 1_400_000) { picture.close(); return bytes; }
  const scale = Math.min(1, most / side);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(picture.width * scale));
  canvas.height = Math.max(1, Math.round(picture.height * scale));
  canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/jpeg', 0.88));
  return blob ? new Uint8Array(await blob.arrayBuffer()) : bytes;
}

/** Plays what came back as sound, and says when it is over. */
export function play(bytes: Uint8Array, type: string): HTMLAudioElement {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const audio = new Audio(url);
  audio.addEventListener('ended', () => URL.revokeObjectURL(url), { once: true });
  void audio.play();
  return audio;
}
