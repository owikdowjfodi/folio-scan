export interface CameraOptions {
  facingMode?: 'environment' | 'user';
  withAudio?: boolean;
}

export interface CameraCapabilities {
  torch: boolean;
  torchEnabled: boolean;
  facingMode: 'environment' | 'user';
  width: number;
  height: number;
}

export interface RecordingResult {
  videoBlob: Blob;
  mimeType: string;
  durationMs: number;
  thumbnailBlob: Blob;
  width: number;
  height: number;
}

const mimeTypes = [
  'video/mp4;codecs=avc1,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

function stopTracks(stream?: MediaStream) {
  stream?.getTracks().forEach(track => track.stop());
}

function invalidState(message: string) {
  return new DOMException(message, 'InvalidStateError');
}

function abortError() {
  return new DOMException('Camera session closed', 'AbortError');
}

function hasFrame(video: HTMLVideoElement) {
  return video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0;
}

function drawFrame(video: HTMLVideoElement, canvas: HTMLCanvasElement, maxWidth: number) {
  const width = Math.min(video.videoWidth, Math.max(1, Math.round(maxWidth)));
  const height = Math.max(1, Math.round(width * video.videoHeight / video.videoWidth));
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Cannot create camera canvas');
  ctx.drawImage(video, 0, 0, width, height);
  return ctx;
}

function jpeg(canvas: HTMLCanvasElement, quality: number) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => {
      if (blob?.size) resolve(blob);
      else reject(new Error('Could not encode camera frame'));
    }, 'image/jpeg', quality);
  });
}

type PhotoConstructor = new (track: MediaStreamTrack) => { takePhoto(): Promise<Blob> };
const pendingPhotos = new WeakSet<MediaStreamTrack>();

async function nativePhoto(track: MediaStreamTrack): Promise<Blob | null> {
  const Capture = (window as Window & { ImageCapture?: PhotoConstructor }).ImageCapture;
  if (!Capture || pendingPhotos.has(track)) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const shot = new Capture(track).takePhoto();
    pendingPhotos.add(track);
    const photo = await Promise.race([
      shot.finally(() => pendingPhotos.delete(track)),
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 140); }),
    ]);
    return photo?.size && /^image\/(jpeg|png|webp)$/i.test(photo.type) ? photo : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export class CameraController {
  private stream?: MediaStream;
  private video?: HTMLVideoElement;
  private facingMode: 'environment' | 'user' = 'environment';
  private withAudio = false;
  private torch = false;
  private generation = 0;
  private destroyed = false;
  private previewCanvas?: HTMLCanvasElement;
  private starting?: Promise<void>;
  private recording?: RecordingSession;
  private extraAudio?: MediaStream;

  async startCamera(videoEl: HTMLVideoElement, options: CameraOptions = {}): Promise<MediaStream> {
    if (this.destroyed) throw invalidState('Camera controller destroyed');
    if (this.starting || this.recording) throw invalidState('Stop recording before changing cameras');
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new DOMException('Camera access requires a secure context', 'NotSupportedError');
    }

    // Mobile devices often cannot open the opposite camera until this one closes.
    this.stopCamera();
    const generation = this.generation;
    const { facingMode = 'environment', withAudio = false } = options;
    const facing = { ideal: facingMode };
    const profiles: (MediaTrackConstraints | true)[] = [
      { facingMode: facing, width: { ideal: 2560 }, height: { ideal: 1440 } },
      { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } },
      true,
    ];
    let stream: MediaStream | undefined;
    for (const video of profiles) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video, audio: withAudio });
        break;
      } catch (error) {
        if (generation !== this.generation) throw abortError();
        if (video === true || (error as Error).name !== 'OverconstrainedError') throw error;
      }
    }
    if (!stream) throw invalidState('Camera unavailable');
    if (generation !== this.generation) {
      stopTracks(stream);
      throw abortError();
    }

    this.video = videoEl;
    this.stream = stream;
    this.withAudio = withAudio;
    this.facingMode = facingMode;
    try {
      const track = stream.getVideoTracks()[0];
      if (!track || track.readyState === 'ended') throw invalidState('No active video track');
      const actual = track.getSettings?.().facingMode;
      if (actual === 'user' || actual === 'environment') this.facingMode = actual;
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.srcObject = stream;
      await videoEl.play();
      if (generation !== this.generation) throw abortError();
      return stream;
    } catch (error) {
      if (generation === this.generation) this.stopCamera();
      throw error;
    }
  }

  async switchCamera(videoEl = this.video): Promise<MediaStream> {
    if (!videoEl) throw invalidState('No camera preview');
    return this.startCamera(videoEl, {
      facingMode: this.facingMode === 'environment' ? 'user' : 'environment',
      withAudio: this.withAudio,
    });
  }

  getCapabilities(): CameraCapabilities {
    const track = this.stream?.getVideoTracks()[0];
    const settings = track?.getSettings?.() as (MediaTrackSettings & { torch?: boolean }) | undefined;
    const caps = track?.getCapabilities?.() as (MediaTrackCapabilities & { torch?: boolean }) | undefined;
    return {
      torch: caps?.torch === true,
      torchEnabled: settings?.torch ?? this.torch,
      facingMode: this.facingMode,
      width: this.video?.videoWidth || settings?.width || 0,
      height: this.video?.videoHeight || settings?.height || 0,
    };
  }

  /** Returns whether the requested change succeeded, including turning the torch off. */
  async setTorch(enabled: boolean): Promise<boolean> {
    const track = this.stream?.getVideoTracks()[0];
    if (!track || !this.getCapabilities().torch) return false;
    try {
      const constraint: MediaTrackConstraintSet & { torch: boolean } = { torch: enabled };
      await track.applyConstraints({ advanced: [constraint] });
      if (this.stream?.getVideoTracks()[0] !== track) return false;
      this.torch = enabled;
      return this.getCapabilities().torchEnabled === enabled;
    } catch { return false; }
  }

  async capturePhotoBlob(videoEl: HTMLVideoElement): Promise<Blob> {
    if (this.destroyed || !hasFrame(videoEl)) throw invalidState('Camera frame not ready');
    // Freeze the fallback at shutter time, before takePhoto can stall the preview.
    const canvas = document.createElement('canvas');
    drawFrame(videoEl, canvas, videoEl.videoWidth);
    const source = videoEl.srcObject;
    const track = source && 'getVideoTracks' in source && !this.recording && !this.starting
      ? source.getVideoTracks()[0] : undefined;
    if (track?.readyState === 'live') {
      const photo = await nativePhoto(track);
      if (photo) return photo;
    }
    return jpeg(canvas, 0.95);
  }

  samplePreviewFrame(videoEl: HTMLVideoElement, maxWidth = 320): ImageData | null {
    if (this.destroyed || !hasFrame(videoEl) || !Number.isFinite(maxWidth) || maxWidth < 1) return null;
    const canvas = this.previewCanvas ??= document.createElement('canvas');
    try {
      const ctx = drawFrame(videoEl, canvas, maxWidth);
      return ctx.getImageData(0, 0, canvas.width, canvas.height);
    } catch { return null; } // Frame lost during orientation change or camera switch.
  }

  isRecording(): boolean {
    return this.recording?.recorder.state === 'recording';
  }

  async startRecording(): Promise<void> {
    if (this.starting || this.recording) throw invalidState('A recording is already in progress');
    const starting = this.beginRecording();
    this.starting = starting;
    try {
      await starting;
    } finally {
      if (this.starting === starting) this.starting = undefined;
    }
  }

  private async beginRecording() {
    const stream = this.stream;
    const video = this.video;
    const track = stream?.getVideoTracks()[0];
    if (!stream || !video || track?.readyState !== 'live' || !hasFrame(video)) {
      throw invalidState('Camera frame not ready');
    }
    if (typeof MediaRecorder === 'undefined') {
      throw new DOMException('Video recording is unavailable', 'NotSupportedError');
    }
    const generation = this.generation;
    let audio = stream.getAudioTracks().find(t => t.readyState === 'live');
    let extra: MediaStream | undefined;
    const release = () => {
      if (extra && this.extraAudio === extra) {
        stopTracks(extra);
        this.extraAudio = undefined;
      }
    };
    try {
      if (!audio) {
        extra = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        if (generation !== this.generation) {
          stopTracks(extra);
          throw abortError();
        }
        this.extraAudio = extra;
        audio = extra.getAudioTracks().find(t => t.readyState === 'live');
      }
      if (!audio) throw invalidState('No active microphone');
      const poster = document.createElement('canvas');
      const width = video.videoWidth;
      const height = video.videoHeight;
      if (!hasFrame(video)) throw invalidState('Camera frame not ready');
      drawFrame(video, poster, 320);
      const thumbnailBlob = await jpeg(poster, 0.87);
      if (generation !== this.generation) throw abortError();
      if (track.readyState !== 'live' || audio.readyState !== 'live') {
        throw invalidState('Recording tracks unavailable');
      }
      // Keep the preview stream stable. Adding tracks to a live recorder can stop it.
      this.recording = new RecordingSession(new MediaStream([track, audio]),
        { width, height, thumbnailBlob }, release);
    } catch (error) {
      release();
      throw error;
    }
  }

  async stopRecording(): Promise<RecordingResult> {
    if (this.starting) await this.starting;
    const session = this.recording;
    if (!session) throw invalidState('No recording in progress');
    try {
      return await session.stop();
    } finally {
      if (this.recording === session) this.recording = undefined;
    }
  }

  stopCamera(): void {
    this.generation++;
    this.starting = undefined;
    this.recording?.discard();
    this.recording = undefined;
    stopTracks(this.extraAudio);
    this.extraAudio = undefined;
    stopTracks(this.stream);
    if (this.video && this.video.srcObject === this.stream) this.video.srcObject = null;
    this.stream = undefined;
    this.video = undefined;
    this.torch = false;
    this.previewCanvas = undefined;
  }

  destroy(): void {
    this.destroyed = true;
    this.stopCamera();
  }
}

type Poster = Pick<RecordingResult, 'width' | 'height' | 'thumbnailBlob'>;

// The recorder can finish by itself (device disconnected) before stopRecording.
// Own the event handlers and completion promise from the very first chunk.
class RecordingSession {
  readonly recorder: MediaRecorder;
  private readonly result: Promise<RecordingResult>;
  private readonly chunks: Blob[] = [];
  private readonly startedAt: number;
  private stoppedAt?: number;
  private timeout?: ReturnType<typeof setTimeout>;
  private complete = false;
  private finish!: (error?: Error) => void;

  constructor(stream: MediaStream, poster: Poster, releaseAudio: () => void) {
    const recorder = this.recorder = startRecorder(stream);
    const video = stream.getVideoTracks()[0];
    const stopOnLoss = () => { void this.stop(); };
    this.startedAt = performance.now();
    this.result = new Promise<RecordingResult>((resolve, reject) => {
      this.finish = error => {
        if (this.complete) return;
        this.complete = true;
        clearTimeout(this.timeout);
        video.removeEventListener('ended', stopOnLoss);
        recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
        if (error && recorder.state !== 'inactive') {
          try { recorder.stop(); } catch { /* No further events can be consumed. */ }
        }
        releaseAudio();
        if (error || !this.chunks.length) {
          reject(error ?? new Error('The recorder returned no video data'));
        } else {
          const mimeType = recorder.mimeType || this.chunks[0].type;
          resolve({
            ...poster,
            videoBlob: new Blob(this.chunks, { type: mimeType }),
            mimeType,
            durationMs: Math.round((this.stoppedAt ?? performance.now()) - this.startedAt),
          });
        }
        this.chunks.length = 0;
      };
    });
    // Preserve a spontaneous failure for the caller's later stopRecording().
    void this.result.catch(() => {});
    recorder.ondataavailable = event => {
      if (event.data.size) this.chunks.push(event.data);
    };
    recorder.onerror = event => {
      this.finish((event as Event & { error?: DOMException }).error ?? new Error('Recording failed'));
    };
    recorder.onstop = () => this.finish();
    video.addEventListener('ended', stopOnLoss);
  }

  stop(): Promise<RecordingResult> {
    if (!this.complete && this.stoppedAt === undefined) {
      this.stoppedAt = performance.now();
      this.timeout = setTimeout(() => this.finish(new Error('Recorder stop timed out')), 10_000);
      try {
        if (this.recorder.state !== 'inactive') this.recorder.stop();
      } catch (error) { this.finish(error as Error); }
    }
    return this.result;
  }

  discard() {
    this.finish(abortError());
  }
}

// Some browsers advertise a container but reject the actual tracks at start().
// Recorder events are queued as tasks, so listeners can attach in this same turn.
function startRecorder(stream: MediaStream): MediaRecorder {
  for (const mimeType of [...mimeTypes, undefined]) {
    if (mimeType && !MediaRecorder.isTypeSupported?.(mimeType)) continue;
    try {
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recorder.start(1000);
      return recorder;
    } catch (error) {
      if (!mimeType || (error as Error).name !== 'NotSupportedError') throw error;
    }
  }
  throw new DOMException('No supported video codec', 'NotSupportedError');
}
