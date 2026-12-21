// Capture only after explicit consent. Closing the mic cancels any pending upload.
export function recordDraft(lang: string, finish: (text: string, error?: string) => void, processing: () => void) {
  const controller = new AbortController();
  let recorder: MediaRecorder | undefined, timer: number | undefined;
  const chunks: Blob[] = [];
  function release() {
    clearTimeout(timer);
    recorder?.stream.getTracks().forEach((t) => t.stop());
  }
  function stop() {
    if (recorder?.state === 'recording') recorder.stop();
    release();
  }
  function abort() {
    controller.abort();
    stop();
  }
  async function upload() {
    release();
    if (controller.signal.aborted) return;
    processing();
    try {
      const ctx = new OfflineAudioContext(1, 1, 16000);
      const audio = await ctx.decodeAudioData(await new Blob(chunks).arrayBuffer());
      const samples = audio.getChannelData(0);
      if (samples.length < 4000 || samples.length > 240000) throw Error();
      const pcm = new Int16Array(samples.length);
      for (let i = 0; i < samples.length; i++) pcm[i] = Math.max(-1, Math.min(1, samples[i])) * 32767;
      const r = await fetch('/api/dictation?lang=' + lang, {
        method: 'POST',
        headers: { 'x-twiggy-client': 'web', 'x-audio-consent': 'yes', 'content-type': 'application/octet-stream' },
        body: pcm,
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(18000)]),
      });
      if (!r.ok) throw Error();
      const { transcript } = await r.json();
      if (!controller.signal.aborted) finish(transcript);
    } catch {
      if (!controller.signal.aborted) finish('', 'Could not transcribe that clip. Try again or type instead.');
    }
  }
  void (async () => {
    let stream: MediaStream | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      if (controller.signal.aborted) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      recorder = new MediaRecorder(stream);
      recorder.ondataavailable = (e) => chunks.push(e.data);
      recorder.onstop = upload;
      recorder.start();
      timer = window.setTimeout(stop, 14000);
    } catch {
      stream?.getTracks().forEach((t) => t.stop());
      if (!controller.signal.aborted) finish('', 'Microphone unavailable. Please check browser permissions or type.');
    }
  })();
  return {
    abort,
    stop: () => {
      if (!recorder) {
        abort();
        finish('');
      } else stop();
    },
  };
}
