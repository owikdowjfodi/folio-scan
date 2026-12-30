import React, { useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowUp,
  ArrowDown,
  Camera,
  Check,
  Download,
  Eye,
  EyeOff,
  FileDown,
  FilePlus2,
  FileText,
  FolderInput,
  GripVertical,
  ImagePlus,
  Pencil,
  RotateCcw,
  Trash2,
  Video,
  X,
} from 'lucide-react';
import {
  formatPageLabel,
  type FolderRecord,
  type FolderSummary,
  type PageNumberConfig,
  type PageNumberFormat,
  type PdfPageSize,
  type ScanFilterMode,
  type ScanPageRecord,
  type VideoRecord,
} from '../types';
import { formatBytes, formatDuration, useBlobUrl } from '../hooks/useBlobUrl';

const FILTER_SHORT_LABEL: Record<ScanFilterMode, string> = {
  smart: '圖文智能',
  bw: '純白黑字',
  vivid: '原彩柔亮',
  original: '原圖',
};

interface PageCardProps {
  page: ScanPageRecord;
  index: number;
  total: number;
  pageLabel: string | null;
  draggingId: string | null;
  dragOverId: string | null;
  onDragStart: (id: string) => void;
  onDragOver: (id: string) => void;
  onDrop: (targetId: string) => void;
  onDragEnd: () => void;
  onInspect: (page: ScanPageRecord) => void;
  onMove: (fromIndex: number, toIndex: number) => void;
  onInsertBefore: (index: number) => void;
  onDelete: (pageId: string) => void;
}

const PageCard: React.FC<PageCardProps> = ({
  page,
  index,
  total,
  pageLabel,
  draggingId,
  dragOverId,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onInspect,
  onMove,
  onInsertBefore,
  onDelete,
}) => {
  const thumbUrl = useBlobUrl(page.thumbnailBlob);

  return (
    <article
      className="page-card"
      draggable
      data-dragging={draggingId === page.id}
      data-drag-over={dragOverId === page.id && draggingId !== page.id}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', page.id);
        onDragStart(page.id);
      }}
      onDragOver={(e) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver(page.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        onDrop(page.id);
      }}
      onDragEnd={onDragEnd}
    >
      <button
        type="button"
        className="page-thumb-btn"
        onClick={() => onInspect(page)}
        aria-label={`檢視第 ${index + 1} 張掃描頁`}
      >
        {thumbUrl && <img src={thumbUrl} alt={`第 ${index + 1} 頁`} loading="lazy" />}
        <span className="page-filter-pill">{FILTER_SHORT_LABEL[page.filter]}</span>
        {pageLabel && <span className="page-number-badge tabular">{pageLabel}</span>}
      </button>

      <div className="page-card-footer">
        <span className="page-seq tabular" title="拖拉可調整次序">
          <GripVertical size={14} />#{index + 1}
        </span>

        <div className="page-card-btns">
          <button
            type="button"
            className="mini-btn"
            title="喺此頁前面插入新頁（後面頁碼自動吞後）"
            aria-label={`喺第 ${index + 1} 頁前插入新頁`}
            onClick={() => onInsertBefore(index)}
          >
            <FilePlus2 size={15} />
          </button>
          <button
            type="button"
            className="mini-btn"
            title="移前一頁"
            aria-label="移前一頁"
            disabled={index === 0}
            onClick={() => onMove(index, index - 1)}
          >
            <ArrowUp size={15} />
          </button>
          <button
            type="button"
            className="mini-btn"
            title="移後一頁"
            aria-label="移後一頁"
            disabled={index === total - 1}
            onClick={() => onMove(index, index + 1)}
          >
            <ArrowDown size={15} />
          </button>
          <button
            type="button"
            className="mini-btn danger"
            title="刪除此頁"
            aria-label="刪除此頁"
            onClick={() => onDelete(page.id)}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>
    </article>
  );
};

interface VideoCardProps {
  video: VideoRecord;
  folders: FolderSummary[];
  onRename: (videoId: string, title: string) => Promise<void>;
  onMove: (videoId: string, targetFolderId: string) => Promise<void>;
  onDelete: (videoId: string) => Promise<void>;
}

const VideoCard: React.FC<VideoCardProps> = ({
  video,
  folders,
  onRename,
  onMove,
  onDelete,
}) => {
  const videoUrl = useBlobUrl(video.videoBlob);
  const posterUrl = useBlobUrl(video.thumbnailBlob);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(video.title);
  const [moving, setMoving] = useState(false);

  const handleDownload = async () => {
    if (!videoUrl) return;
    const ext = video.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const filename = `${video.title}.${ext}`;
    const file = new File([video.videoBlob], filename, { type: video.mimeType });
    const isTouchMobile =
      /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [file] });
    if (isTouchMobile) {
      try {
        await navigator.share({ files: [file], title: filename });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    const a = document.createElement('a');
    a.href = videoUrl;
    a.download = filename;
    a.click();
  };

  return (
    <article className="video-card">
      <div className="video-player-box">
        {videoUrl && <video src={videoUrl} poster={posterUrl} controls playsInline />}
        <span className="video-duration-tag tabular">{formatDuration(video.durationMs)}</span>
      </div>

      <div className="video-meta-row">
        {editing ? (
          <form
            style={{ display: 'flex', gap: 6, flex: 1 }}
            onSubmit={async (e) => {
              e.preventDefault();
              if (draft.trim()) await onRename(video.id, draft.trim());
              setEditing(false);
            }}
          >
            <input
              className="input"
              style={{ minHeight: 34, fontSize: '0.875rem' }}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              autoFocus
            />
            <button type="submit" className="mini-btn" aria-label="儲存">
              <Check size={16} />
            </button>
            <button
              type="button"
              className="mini-btn"
              aria-label="取消"
              onClick={() => {
                setDraft(video.title);
                setEditing(false);
              }}
            >
              <X size={16} />
            </button>
          </form>
        ) : (
          <div style={{ minWidth: 0, flex: 1 }}>
            <h3 className="video-title" title={video.title}>
              {video.title}
            </h3>
            <p className="video-sub tabular">
              {formatBytes(video.videoBlob.size)} ·{' '}
              {new Date(video.createdAt).toLocaleString('zh-HK', {
                month: 'short',
                day: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                hour12: false,
              })}
            </p>
          </div>
        )}
      </div>

      {moving && (
        <div style={{ display: 'flex', gap: 6, alignItems: 'center', padding: '0 4px' }}>
          <select
            className="select-compact"
            style={{ flex: 1 }}
            defaultValue={video.folderId}
            onChange={async (e) => {
              const targetId = e.target.value;
              if (targetId && targetId !== video.folderId) {
                await onMove(video.id, targetId);
              }
              setMoving(false);
            }}
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                移至：{f.name}
              </option>
            ))}
          </select>
          <button type="button" className="mini-btn" onClick={() => setMoving(false)}>
            <X size={15} />
          </button>
        </div>
      )}

      <div className="video-actions-row">
        <button type="button" className="btn btn-sm" onClick={() => void handleDownload()}>
          <Download size={14} />
          下載影片
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setDraft(video.title);
            setEditing(true);
          }}
        >
          <Pencil size={14} />
          改名
        </button>
        {folders.length > 1 && (
          <button type="button" className="btn btn-sm" onClick={() => setMoving((v) => !v)}>
            <FolderInput size={14} />
            轉資料夾
          </button>
        )}
        <button
          type="button"
          className="btn btn-danger btn-sm"
          onClick={() => {
            if (window.confirm(`確定刪除錄影「${video.title}」？`)) {
              void onDelete(video.id);
            }
          }}
        >
          <Trash2 size={14} />
          刪除
        </button>
      </div>
    </article>
  );
};

interface FolderWorkspaceProps {
  folder: FolderRecord;
  allFolders: FolderSummary[];
  pages: ScanPageRecord[];
  videos: VideoRecord[];
  activeTab: 'pages' | 'videos';
  onTabChange: (tab: 'pages' | 'videos') => void;
  onBack: () => void;
  onRenameFolder: (newName: string) => Promise<void>;
  onUpdatePageNumberConfig: (patch: Partial<PageNumberConfig>) => Promise<void>;
  onOpenStudio: (mode: 'scan' | 'video', insertAtIndex?: number) => void;
  onImportFiles: (files: FileList, insertAtIndex?: number) => Promise<void>;
  onReorderPages: (orderedIds: string[]) => Promise<void>;
  onDeletePage: (pageId: string) => Promise<void>;
  onInspectPage: (page: ScanPageRecord) => void;
  onExportPdf: (pageSize: PdfPageSize) => Promise<void>;
  pdfProgress: { current: number; total: number; phase: string } | null;
  importingCount: number;
  onRenameVideo: (videoId: string, title: string) => Promise<void>;
  onMoveVideo: (videoId: string, targetFolderId: string) => Promise<void>;
  onDeleteVideo: (videoId: string) => Promise<void>;
}

export const FolderWorkspace: React.FC<FolderWorkspaceProps> = ({
  folder,
  allFolders,
  pages,
  videos,
  activeTab,
  onTabChange,
  onBack,
  onRenameFolder,
  onUpdatePageNumberConfig,
  onOpenStudio,
  onImportFiles,
  onReorderPages,
  onDeletePage,
  onInspectPage,
  onExportPdf,
  pdfProgress,
  importingCount,
  onRenameVideo,
  onMoveVideo,
  onDeleteVideo,
}) => {
  const [editingTitle, setEditingTitle] = useState(false);
  const [draftTitle, setDraftTitle] = useState(folder.name);
  const [pdfPageSize, setPdfPageSize] = useState<PdfPageSize>('a4');
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [insertPromptIndex, setInsertPromptIndex] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const insertFileInputRef = useRef<HTMLInputElement>(null);

  const cfg = folder.pageNumberConfig;

  const commitTitle = async () => {
    const clean = draftTitle.trim();
    if (clean && clean !== folder.name) {
      await onRenameFolder(clean);
    } else {
      setDraftTitle(folder.name);
    }
    setEditingTitle(false);
  };

  const handleMove = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= pages.length || fromIdx === toIdx) return;
    const next = [...pages];
    const [moved] = next.splice(fromIdx, 1);
    next.splice(toIdx, 0, moved);
    void onReorderPages(next.map((p) => p.id));
  };

  const handleDrop = (targetId: string) => {
    if (!draggingId || draggingId === targetId) return;
    const fromIdx = pages.findIndex((p) => p.id === draggingId);
    const toIdx = pages.findIndex((p) => p.id === targetId);
    if (fromIdx !== -1 && toIdx !== -1) {
      handleMove(fromIdx, toIdx);
    }
    setDraggingId(null);
    setDragOverId(null);
  };

  return (
    <section aria-label={`專案資料夾 ${folder.name}`}>
      <div className="workspace-bar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: '1 1 240px' }}>
          <button type="button" className="btn btn-icon" onClick={onBack} aria-label="返回資料夾書櫃">
            <ArrowLeft size={18} />
          </button>

          {editingTitle ? (
            <form
              style={{ display: 'flex', gap: 6, alignItems: 'center', flex: 1, maxWidth: 360 }}
              onSubmit={(e) => {
                e.preventDefault();
                void commitTitle();
              }}
            >
              <input
                className="input"
                value={draftTitle}
                onChange={(e) => setDraftTitle(e.target.value)}
                autoFocus
                aria-label="修改資料夾名"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setDraftTitle(folder.name);
                    setEditingTitle(false);
                  }
                }}
              />
              <button type="submit" className="btn btn-primary btn-sm">
                儲存
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  setDraftTitle(folder.name);
                  setEditingTitle(false);
                }}
              >
                取消
              </button>
            </form>
          ) : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
              <h1
                style={{
                  margin: 0,
                  fontSize: '1.35rem',
                  fontWeight: 650,
                  letterSpacing: '-0.02em',
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {folder.name}
              </h1>
              <button
                type="button"
                className="mini-btn"
                title="隨時改資料夾名"
                aria-label="修改資料夾名稱"
                onClick={() => {
                  setDraftTitle(folder.name);
                  setEditingTitle(true);
                }}
              >
                <Pencil size={15} />
              </button>
            </div>
          )}
        </div>

        <div className="segmented" role="tablist" aria-label="內容分類">
          <button
            type="button"
            role="tab"
            className="segmented-btn tabular"
            aria-selected={activeTab === 'pages'}
            onClick={() => onTabChange('pages')}
          >
            <FileText size={15} />
            掃描頁 ({pages.length})
          </button>
          <button
            type="button"
            role="tab"
            className="segmented-btn tabular"
            aria-selected={activeTab === 'videos'}
            onClick={() => onTabChange('videos')}
          >
            <Video size={15} />
            錄影片段 ({videos.length})
          </button>
        </div>
      </div>

      {activeTab === 'pages' ? (
        <>
          {/* Primary Scan & Merged PDF Action Bar */}
          <div className="panel-strip">
            <div className="panel-strip-group">
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => onOpenStudio('scan')}
              >
                <Camera size={16} />
                開始聲控掃描
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setInsertPromptIndex(0)}
                title="喺第 1 頁之前插入新頁，原有全部頁碼自動順延吞後"
              >
                <FilePlus2 size={16} />
                最前插一頁
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => fileInputRef.current?.click()}
                disabled={importingCount > 0}
              >
                <ImagePlus size={16} />
                {importingCount > 0 ? `處理中 (${importingCount})…` : '匯入圖片掃描'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void onImportFiles(e.target.files);
                    e.target.value = '';
                  }
                }}
              />
              <input
                ref={insertFileInputRef}
                type="file"
                accept="image/*"
                multiple
                hidden
                onChange={(e) => {
                  if (e.target.files?.length && insertPromptIndex !== null) {
                    const idx = insertPromptIndex;
                    setInsertPromptIndex(null);
                    void onImportFiles(e.target.files, idx);
                    e.target.value = '';
                  }
                }}
              />
            </div>

            <div className="panel-strip-group">
              <select
                className="select-compact"
                value={pdfPageSize}
                onChange={(e) => setPdfPageSize(e.target.value as PdfPageSize)}
                aria-label="PDF 頁面尺寸"
              >
                <option value="a4">A4 標準紙張</option>
                <option value="auto">原頁比例</option>
              </select>
              <button
                type="button"
                className="btn btn-primary btn-sm"
                disabled={pages.length === 0 || Boolean(pdfProgress)}
                onClick={() => void onExportPdf(pdfPageSize)}
              >
                <FileDown size={16} />
                {pdfProgress
                  ? `合併中 ${pdfProgress.current}/${pdfProgress.total}`
                  : `合併單一 PDF (${pages.length} 頁)`}
              </button>
            </div>
          </div>

          {pdfProgress && (
            <div className="panel-strip" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8125rem' }}>
                <span>正在本地合成單一 PDF（保留你排好嘅順序）…</span>
                <span className="tabular">
                  {pdfProgress.current} / {pdfProgress.total}
                </span>
              </div>
              <div className="progress-track">
                <div
                  className="progress-fill"
                  style={{
                    width: `${Math.round((pdfProgress.current / Math.max(1, pdfProgress.total)) * 100)}%`,
                  }}
                />
              </div>
            </div>
          )}

          {/* Page Number Control Strip */}
          <div className="panel-strip">
            <div className="panel-strip-group">
              <button
                type="button"
                className="toggle-chip"
                data-active={cfg.visible && !cfg.cleared}
                onClick={() =>
                  void onUpdatePageNumberConfig({
                    visible: !(cfg.visible && !cfg.cleared),
                    cleared: false,
                  })
                }
              >
                {cfg.visible && !cfg.cleared ? <Eye size={14} /> : <EyeOff size={14} />}
                {cfg.visible && !cfg.cleared ? '顯示右下角頁碼' : '已隱藏頁碼'}
              </button>

              {cfg.cleared ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() =>
                    void onUpdatePageNumberConfig({ cleared: false, visible: true })
                  }
                >
                  <RotateCcw size={14} />
                  恢復自動頁碼
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-danger btn-sm"
                  onClick={() =>
                    void onUpdatePageNumberConfig({ cleared: true, visible: false })
                  }
                >
                  <Trash2 size={14} />
                  一鍵清空全部頁碼
                </button>
              )}
            </div>

            <div className="panel-strip-group">
              <label className="field-inline">
                樣式
                <select
                  className="select-compact"
                  value={cfg.format}
                  disabled={cfg.cleared}
                  onChange={(e) =>
                    void onUpdatePageNumberConfig({ format: e.target.value as PageNumberFormat })
                  }
                >
                  <option value="page_n">Page 1</option>
                  <option value="p_n">P.1</option>
                  <option value="n_of_total">1 / {Math.max(1, pages.length)}</option>
                  <option value="n_only">1</option>
                </select>
              </label>

              <label className="field-inline">
                起始頁碼
                <input
                  type="number"
                  className="num-compact tabular"
                  min={0}
                  max={9999}
                  disabled={cfg.cleared}
                  value={cfg.startNumber}
                  onChange={(e) =>
                    void onUpdatePageNumberConfig({
                      startNumber: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                />
              </label>

              <label className="field-inline" title="例如設為 1 代表第 1 張係封面唔計頁碼">
                略過首頁數
                <input
                  type="number"
                  className="num-compact tabular"
                  min={0}
                  max={Math.max(0, pages.length)}
                  disabled={cfg.cleared}
                  value={cfg.skipLeadingPages}
                  onChange={(e) =>
                    void onUpdatePageNumberConfig({
                      skipLeadingPages: Math.max(0, Number(e.target.value) || 0),
                    })
                  }
                />
              </label>

              <button
                type="button"
                className="toggle-chip"
                data-active={cfg.burnIntoPdf && cfg.visible && !cfg.cleared}
                disabled={cfg.cleared || !cfg.visible}
                onClick={() =>
                  void onUpdatePageNumberConfig({ burnIntoPdf: !cfg.burnIntoPdf })
                }
              >
                PDF 印頁碼：{cfg.burnIntoPdf ? '開' : '關'}
              </button>
            </div>
          </div>

          {pages.length === 0 ? (
            <div className="empty-panel">
              <FileText size={38} strokeWidth={1.5} color="var(--muted)" />
              <h2>呢個資料夾未有掃描頁</h2>
              <p>
                按「開始聲控掃描」逐頁影低書本（講「影相」即刻自動白底黑字＋保護插圖），或者直接匯入現有相片進行文件級掃描處理。
              </p>
              <div className="empty-actions">
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenStudio('scan')}
                >
                  <Camera size={16} />
                  開始聲控掃描
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <ImagePlus size={16} />
                  從裝置匯入書頁相片
                </button>
              </div>
            </div>
          ) : (
            <>
              <p
                style={{
                  margin: '0 0 12px',
                  fontSize: '0.8125rem',
                  color: 'var(--muted)',
                }}
              >
                提示：直接拖拉頁卡、或用「↑ / ↓」自由調整次序；按頁卡上嘅「＋」可喺該頁前插頁，後續全部頁碼會即時自動順延吞後。
              </p>
              <div className="pages-grid">
                {pages.map((page, idx) => (
                  <PageCard
                    key={page.id}
                    page={page}
                    index={idx}
                    total={pages.length}
                    pageLabel={formatPageLabel(idx, pages.length, cfg)}
                    draggingId={draggingId}
                    dragOverId={dragOverId}
                    onDragStart={setDraggingId}
                    onDragOver={setDragOverId}
                    onDrop={handleDrop}
                    onDragEnd={() => {
                      setDraggingId(null);
                      setDragOverId(null);
                    }}
                    onInspect={onInspectPage}
                    onMove={handleMove}
                    onInsertBefore={(i) => setInsertPromptIndex(i)}
                    onDelete={(id) => void onDeletePage(id)}
                  />
                ))}
              </div>
            </>
          )}
        </>
      ) : (
        <>
          <div className="panel-strip">
            <span style={{ fontSize: '0.875rem', color: 'var(--muted)' }}>
              喺呢個資料夾內開拍嘅錄影，講「停止錄影」後會自動歸入「{folder.name}」。
            </span>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenStudio('video')}
            >
              <Video size={16} />
              喺此資料夾聲控錄影
            </button>
          </div>

          {videos.length === 0 ? (
            <div className="empty-panel">
              <Video size={38} strokeWidth={1.5} color="var(--muted)" />
              <h2>未有錄影片段</h2>
              <p>
                按下方按鈕進入聲控錄影，用廣東話講「開始錄影」同「停止錄影」，片段會直接存入「{folder.name}」。
              </p>
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => onOpenStudio('video')}
              >
                <Video size={16} />
                開始聲控錄影
              </button>
            </div>
          ) : (
            <div className="video-grid">
              {videos.map((vid) => (
                <VideoCard
                  key={vid.id}
                  video={vid}
                  folders={allFolders}
                  onRename={onRenameVideo}
                  onMove={onMoveVideo}
                  onDelete={onDeleteVideo}
                />
              ))}
            </div>
          )}
        </>
      )}

      {/* Insert-Before Action Choice Sheet */}
      {insertPromptIndex !== null && (
        <div
          className="modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="插入新頁"
          onClick={() => setInsertPromptIndex(null)}
        >
          <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header">
              <h2>
                {insertPromptIndex === 0
                  ? '喺最前面插入新頁'
                  : `喺第 ${insertPromptIndex + 1} 頁前面插入新頁`}
              </h2>
              <button
                type="button"
                className="mini-btn"
                onClick={() => setInsertPromptIndex(null)}
                aria-label="關閉"
              >
                <X size={18} />
              </button>
            </div>
            <div className="modal-body">
              <p style={{ margin: 0, fontSize: '0.9rem', color: 'var(--muted)' }}>
                插入後，原來第 {insertPromptIndex + 1} 頁及之後嘅全部頁碼都會自動順延吞後（+1）。
              </p>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => {
                    const idx = insertPromptIndex;
                    setInsertPromptIndex(null);
                    onOpenStudio('scan', idx);
                  }}
                >
                  <Camera size={17} />
                  即時打開聲控掃描補影
                </button>
                <button
                  type="button"
                  className="btn"
                  onClick={() => insertFileInputRef.current?.click()}
                >
                  <ImagePlus size={17} />
                  從裝置揀相片插入
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
