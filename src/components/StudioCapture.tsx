import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  FlipHorizontal2,
  HelpCircle,
  ImagePlus,
  Mic,
  MicOff,
  RotateCcw,
  Video,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import type {
  AppSettings,
  CaptureMode,
  DocumentQuad,
  ScanFilterMode,
  VoiceCommandEvent,
  VoiceEngineStatus,
} from '../types';
import { VOICE_REPLY_TEXT } from '../constants/voiceCommands';
import { CameraController, type RecordingResult } from '../engine/cameraController';
import { detectQuadPreview } from '../engine/imageProcessor';
import { VoiceController } from '../engine/voiceController';
import { formatDuration, useBlobUrl } from '../hooks/useBlobUrl';

interface StudioCaptureProps {
  initialMode: CaptureMode;
  folderName?: string;
  insertAtIndex?: number;
  pageCount: number;
  latestThumbBlob?: Blob;
  settings: AppSettings;
  defaultFilter: ScanFilterMode;
  onCaptureBlob: (
    rawBlob: Blob,
    filter: ScanFilterMode,
    quad?: DocumentQuad
  ) => Promise<{ newPageNumber: number; hasIllustration: boolean }>;
  onRetakeLastPage: () => Promise<boolean>;
  onRecordingComplete: (result: RecordingResult) => Promise<void>;
  onOpenVoiceHelp: () => void;
  onClose: () => void;
}

const FILTER_PILLS: { id: ScanFilterMode; label: string }[] = [
  { id: 'smart', label: '圖文智能' },
  { id: 'bw', label: '純白黑字' },
  { id: 'vivid', label: '原彩柔亮' },
  { id: 'original', label: '原圖' },
];

export const StudioCapture: React.FC<StudioCaptureProps> = ({
  initialMode,
  folderName,
  insertAtIndex,
  pageCount,
  latestThumbBlob,
  settings,
  defaultFilter,
  onCaptureBlob,
  onRetakeLastPage,
  onRecordingComplete,
  onOpenVoiceHelp,
  onClose,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const cameraRef = useRef<CameraController | null>(null);
  const voiceRef = useRef<VoiceController | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [mode, setMode] = useState<CaptureMode>(initialMode);
  const [filter, setFilter] = useState<ScanFilterMode>(defaultFilter);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [detectedQuad, setDetectedQuad] = useState<DocumentQuad | undefined>(undefined);
  const [screenQuad, setScreenQuad] = useState<DocumentQuad | undefined>(undefined);
  const lastQuadAtRef = useRef<number>(0);

  const [voiceStatus, setVoiceStatus] = useState<VoiceEngineStatus>('idle');
  const [voiceEnabled, setVoiceEnabled] = useState(settings.voiceAutoListen);
  const [liveTranscript, setLiveTranscript] = useState('');

  const [capturing, setCapturing] = useState(false);
  const [flashActive, setFlashActive] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordingMs, setRecordingMs] = useState(0);
  const [toastText, setToastText] = useState<string | null>(null);

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const quadRef = useRef(detectedQuad);
  quadRef.current = detectedQuad;
  const capturingRef = useRef(capturing);
  capturingRef.current = capturing;
  const recordingRef = useRef(recording);
  recordingRef.current = recording;
  const recordingBusyRef = useRef(false);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;

  const toastTimerRef = useRef<number | undefined>(undefined);
  const latestThumbUrl = useBlobUrl(latestThumbBlob);

  const showToast = useCallback((msg: string) => {
    setToastText(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastText(null), 2400);
  }, []);

  const speakFeedback = useCallback(
    (
      spokenText: string,
      sound?: 'shutter' | 'chime' | 'record_start' | 'record_stop' | 'delete' | 'error'
    ) => {
      voiceRef.current?.reply({
        spokenText,
        sound,
        enableSpeech: settingsRef.current.voiceReplySpeech,
        enableSound: settingsRef.current.voiceReplySound,
      });
    },
    []
  );

  // Initialize camera stream
  const startCameraStream = useCallback(async () => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    setCameraError(null);
    const cam = cameraRef.current ?? new CameraController();
    cameraRef.current = cam;
    try {
      await cam.startCamera(videoEl, { facingMode: 'environment', withAudio: false });
      const caps = cam.getCapabilities();
      setTorchSupported(caps.torch);
      setTorchOn(caps.torchEnabled);
      setCameraReady(true);
    } catch (err) {
      setCameraReady(false);
      const message =
        err instanceof Error && err.name === 'NotAllowedError'
          ? '未授予相機權限，請喺瀏覽器設定允許使用鏡頭，或直接從裝置匯入書頁相片。'
          : '未能啟動鏡頭（可能裝置未連接相機或非 HTTPS 安全環境），你仍可直接匯入相片進行本地掃描。';
      setCameraError(message);
    }
  }, []);

  useEffect(() => {
    void startCameraStream();
    return () => {
      window.clearTimeout(toastTimerRef.current);
      cameraRef.current?.destroy();
      cameraRef.current = null;
    };
  }, [startCameraStream]);

  // Map normalized video-frame quad onto the visible stage box (accounting for object-fit: cover)
  const projectQuadToStage = useCallback((quad: DocumentQuad | undefined): DocumentQuad | undefined => {
    if (!quad) return undefined;
    const videoEl = videoRef.current;
    const stageEl = stageRef.current;
    if (!videoEl || !stageEl || !videoEl.videoWidth || !videoEl.videoHeight) return quad;
    const cw = stageEl.clientWidth;
    const ch = stageEl.clientHeight;
    if (!cw || !ch) return quad;
    const vw = videoEl.videoWidth;
    const vh = videoEl.videoHeight;
    const scale = Math.max(cw / vw, ch / vh);
    const drawnW = vw * scale;
    const drawnH = vh * scale;
    const offsetX = (cw - drawnW) / 2;
    const offsetY = (ch - drawnH) / 2;
    return quad.map((p) => ({
      x: (p.x * drawnW + offsetX) / cw,
      y: (p.y * drawnH + offsetY) / ch,
    })) as DocumentQuad;
  }, []);

  // Live smooth Apple-Scanner-style document edge tracking while in Scan mode
  useEffect(() => {
    if (!cameraReady || mode !== 'scan' || recording) {
      setDetectedQuad(undefined);
      setScreenQuad(undefined);
      return;
    }
    const timer = window.setInterval(() => {
      const videoEl = videoRef.current;
      const cam = cameraRef.current;
      if (!videoEl || !cam || capturingRef.current) return;
      const frame = cam.samplePreviewFrame(videoEl, 280);
      if (!frame) return;
      const found = detectQuadPreview(frame);
      const now = Date.now();
      if (found) {
        lastQuadAtRef.current = now;
        const prev = quadRef.current;
        let smoothed = found;
        if (prev) {
          const drift = prev.reduce(
            (s, p, idx) => s + Math.hypot(p.x - found[idx].x, p.y - found[idx].y),
            0
          );
          // Smooth jitter when hovering over the same sheet; snap fast if paper moved
          if (drift < 0.35) {
            smoothed = prev.map((p, idx) => ({
              x: p.x * 0.55 + found[idx].x * 0.45,
              y: p.y * 0.55 + found[idx].y * 0.45,
            })) as DocumentQuad;
          }
        }
        setDetectedQuad(smoothed);
        setScreenQuad(projectQuadToStage(smoothed));
      } else if (now - lastQuadAtRef.current > 750) {
        setDetectedQuad(undefined);
        setScreenQuad(undefined);
      } else if (quadRef.current) {
        setScreenQuad(projectQuadToStage(quadRef.current));
      }
    }, 170);
    return () => window.clearInterval(timer);
  }, [cameraReady, mode, recording, projectQuadToStage]);

  // Recording elapsed timer
  useEffect(() => {
    if (!recording) {
      setRecordingMs(0);
      return;
    }
    const started = Date.now();
    const timer = window.setInterval(() => {
      setRecordingMs(Date.now() - started);
    }, 250);
    return () => window.clearInterval(timer);
  }, [recording]);

  // Capture single page
  const handleCapturePage = useCallback(
    async (fromVoice = false) => {
      const videoEl = videoRef.current;
      const cam = cameraRef.current;
      if (!cam || !videoEl || !cameraReady || capturingRef.current || recordingRef.current) {
        return;
      }
      setCapturing(true);
      capturingRef.current = true;
      try {
        if (fromVoice && settingsRef.current.captureDelayMs > 0) {
          showToast('穩住鏡頭，即將拍攝…');
          await new Promise((r) => setTimeout(r, settingsRef.current.captureDelayMs));
        }
        setFlashActive(true);
        window.setTimeout(() => setFlashActive(false), 160);
        speakFeedback('', 'shutter');

        const rawBlob = await cam.capturePhotoBlob(videoEl);
        const { newPageNumber, hasIllustration } = await onCaptureBlob(
          rawBlob,
          filterRef.current,
          quadRef.current
        );
        const extra = hasIllustration ? '（已保護插圖）' : '';
        showToast(`已掃描第 ${newPageNumber} 頁${extra}`);
        speakFeedback(`影咗，第 ${newPageNumber} 頁`, 'chime');
      } catch (err) {
        const msg = err instanceof Error ? err.message : '拍攝失敗，請重試';
        showToast(msg);
        speakFeedback('拍攝失敗，請再試', 'error');
      } finally {
        setCapturing(false);
        capturingRef.current = false;
      }
    },
    [cameraReady, onCaptureBlob, showToast, speakFeedback]
  );

  // Start / Stop video recording
  const handleStartVideo = useCallback(async () => {
    const cam = cameraRef.current;
    if (!cam || !cameraReady || recordingRef.current || recordingBusyRef.current) return;
    recordingBusyRef.current = true;
    setMode('video');
    voiceRef.current?.setVideoRecordingActive(true);
    try {
      // Allow exclusive-mic platforms to release recognition audio cleanly
      if (voiceRef.current?.getStatus() === 'recording_mic_busy') {
        await new Promise((r) => setTimeout(r, 180));
      }
      await cam.startRecording();
      setRecording(true);
      recordingRef.current = true;
      showToast('已開始錄影（可講「停止錄影」結束）');
      speakFeedback(VOICE_REPLY_TEXT.start_video, 'record_start');
    } catch (err) {
      voiceRef.current?.setVideoRecordingActive(false);
      const msg =
        err instanceof Error && err.name === 'NotAllowedError'
          ? '未授予麥克風權限，未能開始錄影。'
          : '未能啟動錄影，請檢查相機與麥克風。';
      showToast(msg);
      speakFeedback('未能開始錄影', 'error');
    } finally {
      recordingBusyRef.current = false;
    }
  }, [cameraReady, showToast, speakFeedback]);

  const handleStopVideo = useCallback(async () => {
    const cam = cameraRef.current;
    if (!cam || !recordingRef.current || recordingBusyRef.current) return;
    recordingBusyRef.current = true;
    try {
      const result = await cam.stopRecording();
      setRecording(false);
      recordingRef.current = false;
      await onRecordingComplete(result);
      speakFeedback(
        folderName ? `停止錄影，已存入${folderName}` : '停止錄影，請揀選存放資料夾',
        'record_stop'
      );
    } catch (err) {
      setRecording(false);
      recordingRef.current = false;
      showToast(err instanceof Error ? err.message : '儲存錄影失敗，請重試');
      speakFeedback('儲存錄影失敗', 'error');
    } finally {
      voiceRef.current?.setVideoRecordingActive(false);
      recordingBusyRef.current = false;
    }
  }, [folderName, onRecordingComplete, showToast, speakFeedback]);

  const handleRetake = useCallback(async () => {
    const deleted = await onRetakeLastPage();
    if (deleted) {
      showToast('已刪除上一頁，可以重新拍攝');
      speakFeedback(VOICE_REPLY_TEXT.retake_page, 'delete');
    } else {
      showToast('暫時冇可以刪除嘅頁面');
    }
  }, [onRetakeLastPage, showToast, speakFeedback]);

  // Cantonese Voice Controller Lifecycle
  const handleVoiceCommand = useCallback(
    (event: VoiceCommandEvent) => {
      switch (event.action) {
        case 'start_scan':
          if (!recordingRef.current) {
            setMode('scan');
            showToast(`語音指令：「${event.transcript}」→ 掃描模式`);
            speakFeedback(VOICE_REPLY_TEXT.start_scan, 'chime');
          }
          break;
        case 'capture_page':
          if (modeRef.current === 'scan' && !recordingRef.current) {
            void handleCapturePage(true);
          }
          break;
        case 'retake_page':
          if (!recordingRef.current) {
            void handleRetake();
          }
          break;
        case 'finish_scan':
          if (!recordingRef.current) {
            speakFeedback(VOICE_REPLY_TEXT.finish_scan, 'chime');
            onClose();
          }
          break;
        case 'start_video':
          if (!recordingRef.current) {
            void handleStartVideo();
          }
          break;
        case 'stop_video':
          if (recordingRef.current) {
            void handleStopVideo();
          }
          break;
      }
    },
    [handleCapturePage, handleRetake, handleStartVideo, handleStopVideo, onClose, showToast, speakFeedback]
  );

  const commandHandlerRef = useRef(handleVoiceCommand);
  commandHandlerRef.current = handleVoiceCommand;

  useEffect(() => {
    const vc = new VoiceController({
      onCommand: (evt) => commandHandlerRef.current(evt),
      onStatusChange: (status) => setVoiceStatus(status),
      onTranscript: (text) => setLiveTranscript(text),
    });
    voiceRef.current = vc;
    if (settings.voiceAutoListen && vc.isSupported()) {
      vc.start();
    } else if (!vc.isSupported()) {
      setVoiceStatus('unsupported');
      setVoiceEnabled(false);
    }
    return () => {
      vc.destroy();
      voiceRef.current = null;
    };
  }, [settings.voiceAutoListen]);

  const toggleVoice = () => {
    const vc = voiceRef.current;
    if (!vc) return;
    if (!vc.isSupported()) {
      showToast('此瀏覽器未支援語音辨識，建議使用 Chrome / Edge / Android App。');
      return;
    }
    if (voiceEnabled) {
      vc.stop();
      setVoiceEnabled(false);
      setLiveTranscript('');
    } else {
      vc.start();
      setVoiceEnabled(true);
    }
  };

  const handleFlipCamera = async () => {
    const cam = cameraRef.current;
    const videoEl = videoRef.current;
    if (!cam || !videoEl || recording) return;
    try {
      await cam.switchCamera(videoEl);
      const caps = cam.getCapabilities();
      setTorchSupported(caps.torch);
      setTorchOn(caps.torchEnabled);
    } catch {
      showToast('無法切換前後鏡頭');
    }
  };

  const handleToggleTorch = async () => {
    const cam = cameraRef.current;
    if (!cam) return;
    const ok = await cam.setTorch(!torchOn);
    if (ok) setTorchOn(!torchOn);
  };

  const handleImportSingle = async (files: FileList) => {
    for (const file of Array.from(files)) {
      const { newPageNumber } = await onCaptureBlob(file, filterRef.current);
      showToast(`已匯入並掃描第 ${newPageNumber} 頁`);
    }
  };

  const voiceLabel = (() => {
    if (voiceStatus === 'listening') {
      return liveTranscript ? `聽到：「${liveTranscript}」` : '廣東話聲控監聽中（講「影相」或「開始錄影」）';
    }
    if (voiceStatus === 'paused_for_tts') return '語音回饋播報中…';
    if (voiceStatus === 'recording_mic_busy') return '錄影中（此系統需手動按紅色掣停止）';
    if (voiceStatus === 'denied') return '未授予麥克風權限';
    if (voiceStatus === 'unsupported') return '此瀏覽器不支援語音辨識（可手動操作）';
    return '廣東話聲控已暫停';
  })();

  const quadPoints = screenQuad
    ? screenQuad.map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`).join(' ')
    : null;

  return (
    <div className="studio-overlay" role="dialog" aria-modal="true" aria-label="聲控掃描與錄影工作台">
      <header className="studio-topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            type="button"
            className="studio-btn icon-only"
            disabled={recording}
            onClick={onClose}
            aria-label="返回資料夾"
          >
            <X size={18} />
          </button>
          <span style={{ fontSize: '0.875rem', fontWeight: 600, maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {insertAtIndex !== undefined
              ? `插頁模式（第 ${insertAtIndex + 1} 頁前）`
              : folderName || '快速拍攝／錄影'}
          </span>
        </div>

        <button
          type="button"
          className="voice-capsule"
          onClick={toggleVoice}
          title="點擊開關廣東話聲控"
        >
          <span
            className={`voice-dot ${
              recording
                ? 'recording'
                : voiceStatus === 'listening'
                  ? 'listening'
                  : voiceStatus === 'paused_for_tts' || voiceStatus === 'recording_mic_busy'
                    ? 'busy'
                    : ''
            }`}
          />
          {voiceEnabled ? <Mic size={14} /> : <MicOff size={14} />}
          <span className="voice-capsule-text">{voiceLabel}</span>
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {torchSupported && (
            <button
              type="button"
              className="studio-btn icon-only"
              onClick={() => void handleToggleTorch()}
              aria-label="開關補光燈"
            >
              {torchOn ? <Zap size={17} /> : <ZapOff size={17} />}
            </button>
          )}
          <button
            type="button"
            className="studio-btn icon-only"
            disabled={recording || !cameraReady}
            onClick={() => void handleFlipCamera()}
            aria-label="切換鏡頭"
          >
            <FlipHorizontal2 size={17} />
          </button>
          <button
            type="button"
            className="studio-btn icon-only"
            onClick={onOpenVoiceHelp}
            aria-label="廣東話語音指令說明"
          >
            <HelpCircle size={17} />
          </button>
        </div>
      </header>

      <div className="studio-stage" ref={stageRef}>
        <video
          ref={videoRef}
          className="studio-video"
          playsInline
          muted
          autoPlay
          style={{ display: cameraError ? 'none' : 'block' }}
        />

        {mode === 'scan' && !cameraError && cameraReady && (
          <div className={`studio-detect-pill ${screenQuad ? 'locked' : ''}`}>
            <span className="studio-detect-dot" />
            {screenQuad
              ? '已鎖定中央紙張色塊 — 講「影相」自動裁出 A4'
              : '將畫面正中對準紙張，自動鎖定白色紙塊中…'}
          </div>
        )}

        {mode === 'scan' && !cameraError && cameraReady && !screenQuad && (
          <div className="studio-center-reticle" aria-hidden="true" />
        )}

        {quadPoints && screenQuad && mode === 'scan' && !cameraError && (
          <svg
            className="studio-quad-svg"
            viewBox="0 0 100 100"
            preserveAspectRatio="none"
            aria-hidden="true"
          >
            <polygon
              points={quadPoints}
              fill="rgba(0, 113, 227, 0.18)"
              stroke="#38bdf8"
              strokeWidth="0.7"
              strokeLinejoin="round"
            />
            {screenQuad.map((pt, idx) => (
              <circle
                key={idx}
                cx={(pt.x * 100).toFixed(2)}
                cy={(pt.y * 100).toFixed(2)}
                r="1.35"
                fill="#ffffff"
                stroke="#0071e3"
                strokeWidth="0.45"
              />
            ))}
          </svg>
        )}

        <div className={`studio-shutter-flash ${flashActive ? 'active' : ''}`} />

        {recording && (
          <div className="studio-rec-timer tabular">
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                background: '#ffffff',
              }}
            />
            錄影中 {formatDuration(recordingMs)}
          </div>
        )}

        {cameraError && (
          <div className="studio-fallback">
            <Camera size={40} strokeWidth={1.5} color="#8e8e93" />
            <p style={{ margin: 0, fontSize: '0.9375rem', lineHeight: 1.6 }}>{cameraError}</p>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', justifyContent: 'center' }}>
              <button
                type="button"
                className="studio-btn"
                onClick={() => void startCameraStream()}
              >
                重新連接鏡頭
              </button>
              <button
                type="button"
                className="studio-btn"
                style={{ background: 'var(--accent)', borderColor: 'transparent' }}
                onClick={() => fileInputRef.current?.click()}
              >
                <ImagePlus size={16} />
                直接匯入圖片掃描
              </button>
            </div>
          </div>
        )}

        {toastText && <div className="studio-toast">{toastText}</div>}
      </div>

      <footer className="studio-dock">
        {/* Mode Switcher */}
        <div className="studio-pills" role="tablist" aria-label="拍攝模式">
          <button
            type="button"
            role="tab"
            className="studio-pill"
            data-active={mode === 'scan'}
            disabled={recording}
            onClick={() => setMode('scan')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Camera size={14} /> 單頁掃描
            </span>
          </button>
          <button
            type="button"
            role="tab"
            className="studio-pill"
            data-active={mode === 'video'}
            disabled={recording}
            onClick={() => setMode('video')}
          >
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <Video size={14} /> 聲控錄影
            </span>
          </button>
        </div>

        {/* Scan Filter Strip */}
        {mode === 'scan' && (
          <div className="studio-pills" aria-label="掃描畫質模式">
            {FILTER_PILLS.map((p) => (
              <button
                key={p.id}
                type="button"
                className="studio-pill"
                data-active={filter === p.id}
                onClick={() => setFilter(p.id)}
              >
                {p.label}
              </button>
            ))}
          </div>
        )}

        {/* Shutter Row */}
        <div className="studio-controls-row">
          <div className="studio-left-slot">
            <button
              type="button"
              className="thumb-stack-btn"
              disabled={recording}
              onClick={onClose}
              title="返回整理頁面與匯出 PDF"
              aria-label={`目前共 ${pageCount} 頁，返回整理`}
            >
              {latestThumbUrl ? (
                <img src={latestThumbUrl} alt="最新掃描頁" />
              ) : (
                <Camera size={20} />
              )}
              {pageCount > 0 && <span className="thumb-count-badge tabular">{pageCount}</span>}
            </button>
            {mode === 'scan' && pageCount > 0 && (
              <button
                type="button"
                className="studio-btn icon-only"
                disabled={capturing}
                onClick={() => void handleRetake()}
                title="重影（刪除上一頁）"
                aria-label="重影刪除上一頁"
              >
                <RotateCcw size={16} />
              </button>
            )}
          </div>

          <button
            type="button"
            className="shutter-outer"
            disabled={!cameraReady || (mode === 'scan' && capturing)}
            aria-label={
              mode === 'scan'
                ? '拍攝掃描本頁'
                : recording
                  ? '停止錄影'
                  : '開始錄影'
            }
            onClick={() => {
              if (mode === 'scan') {
                void handleCapturePage(false);
              } else if (recording) {
                void handleStopVideo();
              } else {
                void handleStartVideo();
              }
            }}
          >
            <span
              className={`shutter-inner ${
                mode === 'video' ? (recording ? 'video-active' : 'video-ready') : ''
              }`}
            />
          </button>

          <div className="studio-right-slot">
            {mode === 'scan' && (
              <>
                <button
                  type="button"
                  className="studio-btn icon-only"
                  onClick={() => fileInputRef.current?.click()}
                  title="從相簿匯入書頁"
                  aria-label="從相簿匯入書頁"
                >
                  <ImagePlus size={16} />
                </button>
                <button
                  type="button"
                  className="studio-btn"
                  style={{ background: 'var(--accent)', borderColor: 'transparent' }}
                  onClick={onClose}
                >
                  <Check size={15} />
                  完成
                </button>
              </>
            )}
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) {
              void handleImportSingle(e.target.files);
              e.target.value = '';
            }
          }}
        />
      </footer>
    </div>
  );
};
