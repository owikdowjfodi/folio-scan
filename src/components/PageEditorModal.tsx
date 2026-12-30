import React, { useRef, useState } from 'react';
import { Crop, RotateCw, Sparkles, Trash2, X, Check, Maximize2 } from 'lucide-react';
import type { DocumentQuad, ScanFilterMode, ScanPageRecord } from '../types';
import { useBlobUrl } from '../hooks/useBlobUrl';

interface PageEditorModalProps {
  page: ScanPageRecord;
  pageLabel: string | null;
  positionText: string;
  onReprocess: (
    pageId: string,
    filter: ScanFilterMode,
    rotation: 0 | 90 | 180 | 270,
    quadOverride?: { quad: DocumentQuad | undefined; autoDetectQuad?: boolean }
  ) => Promise<void>;
  onDelete: (pageId: string) => Promise<void>;
  onClose: () => void;
}

const FILTER_OPTIONS: { id: ScanFilterMode; label: string; hint: string }[] = [
  { id: 'smart', label: '圖文智能', hint: '柔白紙底、清晰黑字、自動保留插圖原色' },
  { id: 'bw', label: '純白黑字', hint: '高對比黑白文件，適合純文字書頁' },
  { id: 'vivid', label: '原彩柔亮', hint: '去陰影均勻提亮，完整保留色彩' },
  { id: 'original', label: '原圖', hint: '保留原始拍攝畫面' },
];

const DEFAULT_QUAD: DocumentQuad = [
  { x: 0.08, y: 0.08 },
  { x: 0.92, y: 0.08 },
  { x: 0.92, y: 0.92 },
  { x: 0.08, y: 0.92 },
];

const CORNER_NAMES = ['左上角', '右上角', '右下角', '左下角'];

export const PageEditorModal: React.FC<PageEditorModalProps> = ({
  page,
  pageLabel,
  positionText,
  onReprocess,
  onDelete,
  onClose,
}) => {
  const imageUrl = useBlobUrl(page.processedBlob);
  const originalUrl = useBlobUrl(page.originalBlob);
  const [busy, setBusy] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [draftQuad, setDraftQuad] = useState<DocumentQuad>(
    () => (page.quad ? ([...page.quad.map((p) => ({ ...p }))] as DocumentQuad) : DEFAULT_QUAD)
  );
  const [activeCorner, setActiveCorner] = useState<number | null>(null);
  const cropImgRef = useRef<HTMLImageElement>(null);

  const handleFilterChange = async (filter: ScanFilterMode) => {
    if (filter === page.filter || busy) return;
    setBusy(true);
    try {
      await onReprocess(page.id, filter, page.rotation);
    } finally {
      setBusy(false);
    }
  };

  const handleRotate = async () => {
    if (busy) return;
    const nextRot = (((page.rotation ?? 0) + 90) % 360) as 0 | 90 | 180 | 270;
    setBusy(true);
    try {
      await onReprocess(page.id, page.filter, nextRot);
    } finally {
      setBusy(false);
    }
  };

  const handleStartCrop = () => {
    setDraftQuad(
      page.quad
        ? ([...page.quad.map((p) => ({ ...p }))] as DocumentQuad)
        : ([...DEFAULT_QUAD.map((p) => ({ ...p }))] as DocumentQuad)
    );
    setCropping(true);
  };

  const updateCornerFromPointer = (cornerIndex: number, clientX: number, clientY: number) => {
    const img = cropImgRef.current;
    if (!img) return;
    const rect = img.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = Math.min(0.995, Math.max(0.005, (clientX - rect.left) / rect.width));
    const ny = Math.min(0.995, Math.max(0.005, (clientY - rect.top) / rect.height));
    setDraftQuad((prev) => {
      const next = prev.map((p, i) => (i === cornerIndex ? { x: nx, y: ny } : p)) as DocumentQuad;
      return next;
    });
  };

  const handleApplyCrop = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onReprocess(page.id, page.filter, page.rotation, {
        quad: draftQuad,
        autoDetectQuad: false,
      });
      setCropping(false);
    } finally {
      setBusy(false);
    }
  };

  const handleAutoRedetect = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onReprocess(page.id, page.filter, page.rotation, {
        quad: undefined,
        autoDetectQuad: true,
      });
      setCropping(false);
    } finally {
      setBusy(false);
    }
  };

  const handleFullFrame = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await onReprocess(page.id, page.filter, page.rotation, {
        quad: undefined,
        autoDetectQuad: false,
      });
      setCropping(false);
    } finally {
      setBusy(false);
    }
  };

  const activeInfo = FILTER_OPTIONS.find((f) => f.id === page.filter);
  const svgPoints = draftQuad
    .map((p) => `${(p.x * 100).toFixed(2)},${(p.y * 100).toFixed(2)}`)
    .join(' ');

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="檢視與調整掃描頁">
      <div className="modal-sheet wide">
        <div className="modal-header">
          <div>
            <h2>{cropping ? `${positionText} — 拖動四角裁出文件` : positionText}</h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.8125rem', color: 'var(--muted)' }}>
              {cropping
                ? '拉動四個藍色圓點貼齊紙張四角，再按「套用裁邊」自動拉正去枱面'
                : `${pageLabel ? `顯示頁碼：${pageLabel}` : '頁碼已隱藏／清空'} · ${page.width} × ${page.height}`}
            </p>
          </div>
          <button type="button" className="mini-btn" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {cropping ? (
            <div className="editor-preview-box">
              <div
                className="crop-stage"
                onPointerMove={(e) => {
                  if (activeCorner !== null) {
                    e.preventDefault();
                    updateCornerFromPointer(activeCorner, e.clientX, e.clientY);
                  }
                }}
                onPointerUp={() => setActiveCorner(null)}
                onPointerCancel={() => setActiveCorner(null)}
              >
                {originalUrl && (
                  <img
                    ref={cropImgRef}
                    src={originalUrl}
                    alt="原圖裁邊預覽"
                    draggable={false}
                  />
                )}
                <svg
                  className="crop-svg"
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polygon
                    points={svgPoints}
                    fill="rgba(0, 113, 227, 0.16)"
                    stroke="#38bdf8"
                    strokeWidth="0.9"
                    strokeLinejoin="round"
                  />
                </svg>
                {draftQuad.map((pt, idx) => (
                  <button
                    key={idx}
                    type="button"
                    className={`crop-handle ${activeCorner === idx ? 'dragging' : ''}`}
                    style={{ left: `${pt.x * 100}%`, top: `${pt.y * 100}%` }}
                    aria-label={`調整${CORNER_NAMES[idx]}`}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      e.currentTarget.setPointerCapture(e.pointerId);
                      setActiveCorner(idx);
                    }}
                  >
                    <span className="crop-handle-dot" />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            <div className="editor-preview-box">
              {imageUrl && <img src={imageUrl} alt={positionText} />}
              {pageLabel && <span className="page-number-badge tabular">{pageLabel}</span>}
            </div>
          )}

          {cropping ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void handleAutoRedetect()}
                >
                  <Sparkles size={14} />
                  自動重找紙邊
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => void handleFullFrame()}
                >
                  <Maximize2 size={14} />
                  還原全幅
                </button>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => setCropping(false)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busy}
                  onClick={() => void handleApplyCrop()}
                >
                  <Check size={14} />
                  {busy ? '拉正中…' : '套用裁邊'}
                </button>
              </div>
            </div>
          ) : (
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
                {FILTER_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    className="toggle-chip"
                    data-active={page.filter === opt.id}
                    disabled={busy}
                    onClick={() => void handleFilterChange(opt.id)}
                  >
                    {opt.id === 'smart' && <Sparkles size={14} />}
                    {opt.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="toggle-chip"
                  disabled={busy}
                  onClick={handleStartCrop}
                >
                  <Crop size={14} />
                  調整裁邊
                </button>
                <button
                  type="button"
                  className="toggle-chip"
                  disabled={busy}
                  onClick={() => void handleRotate()}
                >
                  <RotateCw size={14} />
                  旋轉 90°
                </button>
              </div>
              <p style={{ margin: 0, fontSize: '0.8125rem', color: 'var(--muted)' }}>
                {busy ? '正在本地重新處理無損掃描影像…' : activeInfo?.hint}
              </p>
            </div>
          )}
        </div>

        <div className="modal-footer" style={{ justifyContent: 'space-between' }}>
          <button
            type="button"
            className="btn btn-danger btn-sm"
            disabled={busy}
            onClick={async () => {
              await onDelete(page.id);
              onClose();
            }}
          >
            <Trash2 size={15} />
            刪除此頁
          </button>
          <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
            完成
          </button>
        </div>
      </div>
    </div>
  );
};
