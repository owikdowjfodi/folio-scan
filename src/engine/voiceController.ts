import { VOICE_COMMAND_PHRASES } from '../constants/voiceCommands';
import type {
  VoiceCommandAction, VoiceCommandEvent, VoiceEngineStatus, VoiceReplyOptions,
} from '../types';

const aliases: Record<string, string> = {
  录: '錄', 綠: '錄', 绿: '錄', 开: '開', 结: '結', 扫: '掃', 骚: '掃', 騷: '掃',
  瞄: '描', 映: '影', 张: '張', 页: '頁', 删: '刪', 咗: '左', 制: '製',
  机: '機', 转: '轉', 继: '繼', 续: '續', 从: '從', 铲: '剷',
};

function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase()
    .replace(/[\p{P}\p{S}\s\u200b-\u200d]+/gu, ' ')
    .trim()
    .replace(/([^a-z]) | (?![a-z])/g, '$1')
    .replace(/\p{Script=Han}/gu, char => aliases[char] ?? char)
    .replace(/影[象像]/g, '影相')
    .replace(/影1張/g, '影一張');
}

// Keep the guide's common aliases, with explicit precedence for overlapping phrases.
const overrides: Record<VoiceCommandAction, string[]> = {
  stop_video: ['唔錄', '停錄影', '停止錄', '停止錄製', '錄影完成', '錄影結束'],
  start_video: ['錄影模式', '開始錄製'],
  finish_scan: ['拍完', '停止影相', '停止拍照', '結束影相', 'finish scanning', 'stop scanning'],
  start_scan: [],
  retake_page: ['刪除上一頁', '刪除上一張'],
  capture_page: ['影多張', '影多一張', '咔嚓', '咔擦', '卡嚓', 'take photo', 'take a photo'],
};

const NEGATION_RE = /唔好|不要|別|唔想|唔使|唔洗|咪影|咪錄|唔影|唔拍|don t|do not/;

const phrases = (Object.keys(overrides) as VoiceCommandAction[]).flatMap(action => {
  const variants = new Set([...overrides[action], ...VOICE_COMMAND_PHRASES[action]]
    .filter(word => word.length > 1 && !(action === 'stop_video' && word === '拍完'))
    .map(normalize));
  return [...variants].sort((a, b) => b.length - a.length).map(phrase => ({
    action, phrase,
    // Don't capture words such as "scanner", "recording" or "recapture".
    pattern: /^[a-z]/.test(phrase)
      ? new RegExp(`(?:^|[^a-z0-9])${phrase.replaceAll(' ', ' ?')}(?![a-z0-9])`) : null,
  }));
});

function isNegated(text: string): boolean {
  return NEGATION_RE.test(text);
}

function match(text: string) {
  if (!text || isNegated(text)) return;
  return phrases.find(({ phrase, pattern }) => pattern ? pattern.test(text) : text.includes(phrase));
}

export function matchCantoneseCommand(transcript: string): VoiceCommandAction | null {
  return match(normalize(transcript))?.action ?? null;
}

export interface VoiceControllerCallbacks {
  onCommand?: (event: VoiceCommandEvent) => void;
  onStatusChange?: (status: VoiceEngineStatus) => void;
  onTranscript?: (transcript: string, isFinal: boolean) => void;
}

// SpeechRecognition is still missing from several versions of lib.dom.
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  processLocally?: boolean;
  onresult: ((event: { resultIndex: number; results: SpeechRecognitionResultList }) => void) | null;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  start(): void;
  abort(): void;
}

type RecognitionConstructor = new () => Recognition;

function recognitionConstructor() {
  if (typeof window === 'undefined') return;
  const browser = window as Window & {
    SpeechRecognition?: RecognitionConstructor;
    webkitSpeechRecognition?: RecognitionConstructor;
  };
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

function requiresExclusiveMic(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)
    || (/AppleWebKit/.test(ua) && !/Chrom(?:e|ium)|Android|Edg\//.test(ua));
}

function cantoneseVoice(synth: SpeechSynthesis): SpeechSynthesisVoice | undefined {
  const all = synth.getVoices();
  const locale = (voice: SpeechSynthesisVoice) => voice.lang.replaceAll('_', '-');
  const local = all.filter(voice => voice.localService);
  return local.find(v => /^(zh|yue)(-Hant)?-HK\b/i.test(locale(v)))
    ?? local.find(v => /^yue\b/i.test(locale(v)))
    ?? all.find(v => /^(zh|yue)(-Hant)?-HK\b/i.test(locale(v)))
    ?? all.find(v => /^yue\b/i.test(locale(v)))
    ?? local.find(v => /^zh(-Hant)?-TW\b/i.test(locale(v)))
    ?? all.find(v => /^zh\b/i.test(locale(v)));
}

export class VoiceController implements VoiceControllerCallbacks {
  onCommand?: VoiceControllerCallbacks['onCommand'];
  onStatusChange?: VoiceControllerCallbacks['onStatusChange'];
  onTranscript?: VoiceControllerCallbacks['onTranscript'];

  private status: VoiceEngineStatus = 'idle';
  private recognition?: Recognition;
  private shouldBeListening = false;
  private destroyed = false;
  private recording = false;
  private micBusy = false;
  private lang = 'zh-HK';
  private failures = 0;
  private restartTimer?: ReturnType<typeof setTimeout>;
  private lastCommand = new Map<VoiceCommandAction, number>();
  private audio?: AudioContext;
  private utterance?: SpeechSynthesisUtterance;
  private speechTimer?: ReturnType<typeof setTimeout>;
  private speaking = false;

  constructor(callbacks: VoiceControllerCallbacks = {}) {
    this.onCommand = callbacks.onCommand;
    this.onStatusChange = callbacks.onStatusChange;
    this.onTranscript = callbacks.onTranscript;
  }

  static isSupported(): boolean {
    return !!recognitionConstructor();
  }

  isSupported(): boolean {
    return VoiceController.isSupported();
  }

  getStatus(): VoiceEngineStatus {
    return this.status;
  }

  private setStatus(status: VoiceEngineStatus) {
    if (this.status === status) return;
    this.status = status;
    this.onStatusChange?.(status);
  }

  start(): void {
    if (this.destroyed || this.shouldBeListening) return;
    // Some browsers load their installed voice list only after the first query.
    if (typeof window !== 'undefined') window.speechSynthesis?.getVoices();
    this.shouldBeListening = true;
    this.failures = 0;
    this.listen();
  }

  stop(): void {
    this.shouldBeListening = false;
    this.disconnect();
    this.cancelReply();
    this.lastCommand.clear();
    this.setStatus('idle');
  }

  destroy(): void {
    this.destroyed = true;
    this.stop();
    void this.audio?.close().catch(() => {});
    this.audio = undefined;
    this.onCommand = this.onStatusChange = this.onTranscript = undefined;
  }

  setVideoRecordingActive(active: boolean): void {
    if (this.destroyed || this.recording === active) return;
    this.recording = active;
    this.micBusy = active && requiresExclusiveMic();
    if (this.micBusy) this.disconnect();
    this.listen();
  }

  private disconnect() {
    clearTimeout(this.restartTimer);
    this.restartTimer = undefined;
    const rec = this.recognition;
    if (!rec) return;
    this.recognition = undefined;
    rec.onresult = rec.onstart = rec.onerror = rec.onend = null;
    try { rec.abort(); } catch { /* Already ended. */ }
  }

  private unavailable(status: 'denied' | 'unsupported') {
    this.shouldBeListening = false;
    this.setStatus(status);
  }

  private listen() {
    if (!this.shouldBeListening || this.destroyed || this.recognition || this.restartTimer) return;
    if (this.micBusy) return this.setStatus('recording_mic_busy');
    if (this.speaking) return this.setStatus('paused_for_tts');
    const Constructor = recognitionConstructor();
    if (!Constructor) return this.unavailable('unsupported');

    let rec: Recognition;
    try {
      rec = new Constructor();
      rec.lang = this.lang;
      rec.continuous = rec.interimResults = true;
      rec.maxAlternatives = 3;
    } catch { return this.unavailable('unsupported'); }

    this.recognition = rec;
    let started = performance.now();
    rec.onstart = () => {
      if (this.recognition !== rec) return;
      started = performance.now();
      this.setStatus('listening');
    };
    // A slot may receive dozens of revisions and a final after the cooldown.
    // Consume it once, even when the final text differs from the interim.
    const consumed = new Set<number>();
    rec.onresult = ({ resultIndex, results }) => {
      if (this.recognition !== rec) return;
      this.failures = 0;
      for (let i = resultIndex; i < results.length && this.recognition === rec; i++) {
        const result = results[i];
        if (!result?.length) continue;
        this.onTranscript?.(result[0].transcript, result.isFinal);
        if (this.recognition !== rec || consumed.has(i)) continue;
        // If the top hypothesis expresses negation (e.g. 「唔好影相」「唔好錄影」),
        // ignore all lower-ranked alternatives in this slot to prevent false triggers.
        const topNormalized = normalize(result[0].transcript);
        if (isNegated(topNormalized)) {
          if (result.isFinal) consumed.add(i);
          continue;
        }
        for (let j = 0; j < (result.isFinal ? result.length : 1); j++) {
          const { transcript, confidence } = result[j];
          const text = normalize(transcript);
          const candidate = match(text);
          if (!candidate) continue;
          const { action, phrase } = candidate;
          if (!result.isFinal) {
            // Require final result for destructive or recording state changes so
            // negated prefixes (「唔好…」「停止…」) cannot fire prematurely.
            if (action !== 'capture_page') break;
            if (text !== phrase || confidence < 0.88) break;
            const partial = text.slice(text.lastIndexOf(phrase));
            if (phrases.some(p => p.action !== action && p.phrase.startsWith(phrase)
                && p.phrase.startsWith(partial))) break;
          }
          consumed.add(i);
          const now = performance.now();
          if (now - (this.lastCommand.get(action) ?? -Infinity) < 1100) break;
          this.lastCommand.set(action, now);
          this.onCommand?.({ action, transcript, confidence, timestamp: Date.now() });
          break;
        }
      }
    };

    const ended = (error?: string) => {
      if (this.recognition !== rec) return;
      this.disconnect();
      if (error === 'not-allowed' || error === 'service-not-allowed') return this.unavailable('denied');
      if (error === 'language-not-supported') {
        if (this.lang !== 'zh-HK') return this.unavailable('unsupported');
        this.lang = 'yue-Hant-HK';
      }
      if (error === 'audio-capture' && this.recording) {
        this.micBusy = true;
        return this.setStatus('recording_mic_busy');
      }
      if (performance.now() - started > 10_000) this.failures = 0;
      const delay = Math.min(8000, 200 * 2 ** Math.min(this.failures++, 6));
      this.restartTimer = setTimeout(() => {
        this.restartTimer = undefined;
        this.listen();
      }, delay);
      if (error && !['no-speech', 'aborted', 'language-not-supported'].includes(error)) {
        this.setStatus('error');
      }
    };
    rec.onend = () => ended();
    rec.onerror = event => ended(event.error);
    try { rec.start(); } catch (error) {
      const name = (error as Error).name;
      ended(name === 'NotAllowedError' ? 'not-allowed'
        : name === 'NotSupportedError' ? 'language-not-supported' : 'start-failed');
    }
  }


  private cancelReply() {
    clearTimeout(this.speechTimer);
    this.speaking = false;
    const utterance = this.utterance;
    if (!utterance) return;
    this.utterance = undefined;
    utterance.onend = utterance.onerror = null;
    window.speechSynthesis.cancel();
  }

  reply(options: VoiceReplyOptions): void {
    if (this.destroyed || typeof window === 'undefined') return;
    if (options.enableSound !== false && options.sound) {
      try {
        const Context = window.AudioContext
          ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Context) {
          const context = this.audio ??= new Context();
          if (context.state === 'suspended') void context.resume().catch(() => {});
          playCue(context, options.sound);
        }
      } catch { /* Sound is optional on devices with restricted audio playback. */ }
    }

    const text = options.spokenText?.trim();
    if (!text || options.enableSpeech === false || !window.speechSynthesis
        || !window.SpeechSynthesisUtterance) return;
    const synth = window.speechSynthesis;
    const voice = cantoneseVoice(synth);

    this.cancelReply();
    const utterance = new window.SpeechSynthesisUtterance(text);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang || 'zh-HK';
    utterance.rate = 1.12;
    this.utterance = utterance;
    this.speaking = true;
    this.disconnect();
    this.listen(); // Publish the appropriate pause state before audio starts.
    if (this.utterance !== utterance) return;

    const finish = () => {
      if (this.utterance !== utterance) return;
      this.utterance = undefined;
      clearTimeout(this.speechTimer);
      this.speechTimer = setTimeout(() => {
        this.speaking = false;
        this.listen();
      }, 350);
    };
    utterance.onend = utterance.onerror = finish;
    // Some mobile engines drop the completion event when interrupted.
    this.speechTimer = setTimeout(() => {
      if (this.utterance !== utterance) return;
      finish();
      synth.cancel();
    }, Math.max(5000, text.length * 550));
    try { synth.speak(utterance); } catch { finish(); }
  }
}

function playCue(ctx: AudioContext, sound: NonNullable<VoiceReplyOptions['sound']>) {
  const now = ctx.currentTime;
  function envelope(at: number, duration: number, peak: number) {
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(peak, at + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    gain.connect(ctx.destination);
    return gain;
  }
  function tone(hz: number, delay: number, duration: number, peak: number, endHz = hz) {
    const at = now + delay;
    const osc = ctx.createOscillator();
    osc.frequency.setValueAtTime(hz, at);
    osc.frequency.exponentialRampToValueAtTime(endHz, at + duration);
    osc.connect(envelope(at, duration, peak));
    osc.start(at);
    osc.stop(at + duration);
  }
  switch (sound) {
    case 'shutter': {
      const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.055), ctx.sampleRate);
      const samples = buffer.getChannelData(0);
      for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
      for (const delay of [0, 0.045]) {
        const burst = ctx.createBufferSource();
        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = delay ? 1450 : 3200;
        burst.buffer = buffer;
        burst.connect(filter).connect(envelope(now + delay, 0.055, 0.38));
        burst.start(now + delay);
      }
      tone(1800, 0, 0.024, 0.055);
      break;
    }
    case 'chime':
      tone(784, 0, 0.25, 0.105);
      tone(1175, 0.085, 0.34, 0.08);
      break;
    case 'record_start':
    case 'record_stop': {
      const rising = sound === 'record_start';
      tone(rising ? 660 : 990, 0, 0.14, 0.12);
      tone(rising ? 990 : 660, 0.092, 0.17, 0.12);
      break;
    }
    case 'delete':
      tone(490, 0, 0.13, 0.15, 130);
      break;
    case 'error':
      tone(190, 0, 0.105, 0.16, 125);
      break;
  }
}
