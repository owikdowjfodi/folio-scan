import React, { useState } from 'react';
import { RotateCw, Trash2, X, Sparkles } from 'lucide-react';
import type { ScanFilterMode, ScanPageRecord } from '../types';
import { useBlobUrl } from '../hooks/useBlobUrl';

interface PageEditorModalProps {
  page: ScanPageRecord;
  pageLabel: string | null;
  positionText: string;
  onReprocess: (
    pageId: string,
    filter: ScanFilterMode,
    rotation: 0 | 90 | 180 | 270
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

export const PageEditorModal: React.FC<PageEditorModalProps> = ({
  page,
  pageLabel,
  positionText,
  onReprocess,
  onDelete,
  onClose,
}) => {
  const imageUrl = useBlobUrl(page.processedBlob);
  const [busy, setBusy] = useState(false);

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

  const activeInfo = FILTER_OPTIONS.find((f) => f.id === page.filter);

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="檢視與調整掃描頁">
      <div className="modal-sheet wide">
        <div className="modal-header">
          <div>
            <h2>{positionText}</h2>
            <p style={{ margin: '2px 0 0', fontSize: '0.8125rem', color: 'var(--muted)' }}>
              {pageLabel ? `顯示頁碼：${pageLabel}` : '頁碼已隱藏／清空'} · {page.width} × {page.height}
            </p>
          </div>
          <button type="button" className="mini-btn" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="editor-preview-box">
            {imageUrl && <img src={imageUrl} alt={positionText} />}
            {pageLabel && <span className="page-number-badge tabular">{pageLabel}</span>}
          </div>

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
