export type ScanFilterMode = 'smart' | 'bw' | 'vivid' | 'original';

export type PageNumberFormat = 'page_n' | 'p_n' | 'n_of_total' | 'n_only';

export type PdfPageSize = 'a4' | 'auto';

export type CaptureMode = 'scan' | 'video';

export type ThemeMode = 'light' | 'dark' | 'system';

export interface NormalizedPoint {
  /** Normalized X coordinate in [0, 1] */
  x: number;
  /** Normalized Y coordinate in [0, 1] */
  y: number;
}

/** Four corners ordered: Top-Left, Top-Right, Bottom-Right, Bottom-Left */
export type DocumentQuad = [
  NormalizedPoint,
  NormalizedPoint,
  NormalizedPoint,
  NormalizedPoint
];

export interface PageNumberConfig {
  /** Whether page numbers are currently displayed in UI and burned into PDF */
  visible: boolean;
  /** Whether user explicitly cleared all page numbers (one-tap clear) */
  cleared: boolean;
  /** Starting page number (default 1; e.g. 1 means first counted page is Page 1) */
  startNumber: number;
  /** Number of leading pages to skip before numbering starts (e.g. 0 = number from first page; 1 = skip cover) */
  skipLeadingPages: number;
  /** Display format */
  format: PageNumberFormat;
  /** Whether to embed page numbers into exported merged PDF */
  burnIntoPdf: boolean;
}

export interface FolderRecord {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  pageNumberConfig: PageNumberConfig;
  defaultFilter: ScanFilterMode;
}

export interface ScanPageRecord {
  id: string;
  folderId: string;
  /** Zero-based sequential order within folder */
  order: number;
  createdAt: number;
  updatedAt: number;
  filter: ScanFilterMode;
  /** Original uncropped camera/imported image Blob */
  originalBlob: Blob;
  /** Processed document-quality JPEG Blob */
  processedBlob: Blob;
  /** Lightweight thumbnail JPEG Blob (~320px) for smooth 100+ page grids */
  thumbnailBlob: Blob;
  width: number;
  height: number;
  /** Optional normalized crop quadrilateral applied to originalBlob */
  quad?: DocumentQuad;
  /** Rotation in degrees (0, 90, 180, 270) */
  rotation: 0 | 90 | 180 | 270;
}

export interface VideoRecord {
  id: string;
  folderId: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  durationMs: number;
  mimeType: string;
  videoBlob: Blob;
  thumbnailBlob?: Blob;
  width?: number;
  height?: number;
}

export interface FolderSummary extends FolderRecord {
  pageCount: number;
  videoCount: number;
  coverThumbnailBlob?: Blob;
}

export type VoiceCommandAction =
  | 'capture_page'
  | 'retake_page'
  | 'start_scan'
  | 'finish_scan'
  | 'start_video'
  | 'stop_video';

export type VoiceEngineStatus =
  | 'idle'
  | 'listening'
  | 'paused_for_tts'
  | 'recording_mic_busy'
  | 'denied'
  | 'unsupported'
  | 'error';

export interface VoiceCommandEvent {
  action: VoiceCommandAction;
  transcript: string;
  confidence: number;
  timestamp: number;
}

export interface VoiceReplyOptions {
  /** Cantonese spoken reply text (SpeechSynthesis zh-HK) */
  spokenText?: string;
  /** Synthesized crisp sound effect */
  sound?: 'shutter' | 'chime' | 'record_start' | 'record_stop' | 'delete' | 'error';
  /** Whether voice speech output is enabled */
  enableSpeech?: boolean;
  /** Whether sound effects are enabled */
  enableSound?: boolean;
}

export interface ProcessImageRequest {
  blob: Blob;
  filter: ScanFilterMode;
  quad?: DocumentQuad;
  rotation?: 0 | 90 | 180 | 270;
  autoDetectQuad?: boolean;
  maxDimension?: number;
}

export interface ProcessImageResult {
  processedBlob: Blob;
  thumbnailBlob: Blob;
  width: number;
  height: number;
  detectedQuad?: DocumentQuad;
  hasIllustrationRegions: boolean;
  processingMs: number;
}

export interface PdfExportOptions {
  folder: FolderRecord;
  pages: ScanPageRecord[];
  pageSize: PdfPageSize;
  /** JPEG recompression quality if needed (0.7 - 0.95) */
  quality?: number;
  onProgress?: (progress: {
    current: number;
    total: number;
    phase: 'preparing' | 'embedding' | 'finalizing';
  }) => void;
}

export interface PdfExportResult {
  blob: Blob;
  filename: string;
  pageCount: number;
  sizeBytes: number;
}

export interface AppSettings {
  theme: ThemeMode;
  voiceAutoListen: boolean;
  voiceReplySpeech: boolean;
  voiceReplySound: boolean;
  captureDelayMs: 0 | 800;
  defaultFilter: ScanFilterMode;
  defaultPdfPageSize: PdfPageSize;
}

export const DEFAULT_PAGE_NUMBER_CONFIG: PageNumberConfig = {
  visible: true,
  cleared: false,
  startNumber: 1,
  skipLeadingPages: 0,
  format: 'page_n',
  burnIntoPdf: true,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: 'system',
  voiceAutoListen: true,
  voiceReplySpeech: true,
  voiceReplySound: true,
  captureDelayMs: 0,
  defaultFilter: 'smart',
  defaultPdfPageSize: 'a4',
};

export function formatPageLabel(
  zeroBasedIndex: number,
  totalPages: number,
  config: PageNumberConfig
): string | null {
  if (!config.visible || config.cleared) return null;
  if (zeroBasedIndex < config.skipLeadingPages) return null;
  const displayNum = config.startNumber + (zeroBasedIndex - config.skipLeadingPages);
  const countedTotal = Math.max(1, totalPages - config.skipLeadingPages);
  switch (config.format) {
    case 'page_n':
      return `Page ${displayNum}`;
    case 'p_n':
      return `P.${displayNum}`;
    case 'n_of_total':
      return `${displayNum} / ${countedTotal}`;
    case 'n_only':
      return `${displayNum}`;
  }
}
