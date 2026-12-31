// Opens the microphone and the computer's sound on one 16 kHz clock and passes the audio to the recorder's port.
{
  type Kind = 'microphone' | 'system';
  interface Options { microphone: string; systemSound: boolean; echoCancellation: boolean; noiseSuppression: boolean }

  const report = (kind: Kind, reason: 'lost' | 'fallback') => (window as unknown as { capture: { report(k: Kind, r: string): void } }).capture.report(kind, reason);
  const inputs: Partial<Record<Kind, { node: MediaStreamAudioSourceNode; track: MediaStreamTrack }>> = {};
  let options: Options, context: AudioContext, blocks: AudioWorkletNode;
  let defaults = { audioinput: '', audiooutput: '' };

  // The recorder's port is replaced when the recorder restarts. The first one can arrive after start is called.
  let port: MessagePort | undefined, connected: () => void;
  const connection = new Promise<void>((resolve) => { connected = resolve; });
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.data !== 'port') return;
    port = e.ports[0];
    connected();
  });

  async function devices(): Promise<MediaDeviceInfo[]> { return navigator.mediaDevices.enumerateDevices(); }

  async function currentDefaults(): Promise<typeof defaults> {
    const all = await devices(), label = (kind: MediaDeviceKind) => all.find((d) => d.kind === kind && d.deviceId === 'default')?.label ?? '';
    return { audioinput: label('audioinput'), audiooutput: label('audiooutput') };
  }

  async function openMicrophone(): Promise<MediaStreamTrack> {
    // "all" also removes sound played by other programs, such as Zoom or Teams. Plain true removes only this app's own.
    const echoCancellation = (options.echoCancellation ? 'all' : false) as unknown as boolean; // newer than the type definitions
    const processing = { echoCancellation, noiseSuppression: options.noiseSuppression, autoGainControl: false };
    const open = async (extra: MediaTrackConstraints) => (await navigator.mediaDevices.getUserMedia({ audio: { ...processing, ...extra } })).getAudioTracks()[0]!;
    if (!options.microphone) return open({});
    const chosen = (await devices()).find((d) => d.kind === 'audioinput' && d.label === options.microphone);
    if (chosen) return open({ deviceId: { exact: chosen.deviceId } });
    report('microphone', 'fallback');
    return open({});
  }

  async function openSystem(): Promise<MediaStreamTrack> {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }, video: true });
    stream.getVideoTracks().forEach((t) => t.stop());
    const track = stream.getAudioTracks()[0];
    // macOS gives an already ended track, with no error, when permission is missing.
    if (track?.readyState !== 'live') throw new Error('The computer\'s sound is not available. Check that this app has permission to record it');
    return track;
  }

  async function open(kind: Kind): Promise<string> {
    const track = await (kind === 'microphone' ? openMicrophone() : openSystem());
    const node = context.createMediaStreamSource(new MediaStream([track]));
    inputs[kind]?.node.disconnect();
    inputs[kind]?.track.stop();
    node.connect(blocks, 0, kind === 'microphone' ? 0 : 1);
    inputs[kind] = { node, track };
    if (context.state !== 'running') void context.resume(); // sleep can suspend it
    track.addEventListener('ended', () => { if (inputs[kind]?.track === track) report(kind, 'lost'); });
    return track.label;
  }

  async function start(wanted: Options): Promise<string> {
    options = wanted;
    context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule('worklet.js');
    blocks = new AudioWorkletNode(context, 'blocks', { numberOfInputs: 2, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    blocks.connect(context.destination); // silent, but keeps the graph running
    const microphone = await open('microphone');
    if (options.systemSound) await open('system');
    defaults = await currentDefaults();
    await connection;
    blocks.port.onmessage = (e) => port!.postMessage(e.data);
    await context.resume();

    // Plugging in a headset changes the default device without ending the old track, which would then record silence.
    let timer = 0;
    navigator.mediaDevices.addEventListener('devicechange', () => {
      clearTimeout(timer);
      timer = window.setTimeout(async () => {
        const now = await currentDefaults(), before = defaults;
        defaults = now;
        if (options.systemSound && now.audiooutput !== before.audiooutput) report('system', 'lost');
        if (!options.microphone && now.audioinput !== before.audioinput) report('microphone', 'lost');
      }, 500);
    });
    return microphone;
  }

  function stop(): void {
    blocks.port.onmessage = null;
    port!.postMessage('end');
    void context.close();
    for (const input of Object.values(inputs)) input.track.stop();
  }

  // Called by the main process with a user gesture, which capturing system sound requires.
  Object.assign(window, { startCapture: start, openSource: open, stopCapture: stop });
}
