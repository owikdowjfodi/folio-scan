import React, { useState } from 'react';
import { Check, FolderPlus, Video, X } from 'lucide-react';
import type { FolderSummary } from '../types';
import { formatDuration, useBlobUrl } from '../hooks/useBlobUrl';

interface SaveVideoSheetProps {
  folders: FolderSummary[];
  videoBlob: Blob;
  thumbnailBlob?: Blob;
  durationMs: number;
  defaultFolderId?: string;
  onSaveToExisting: (folderId: string, title: string) => Promise<void>;
  onSaveToNewFolder: (folderName: string, title: string) => Promise<void>;
  onDiscard: () => void;
}

export const SaveVideoSheet: React.FC<SaveVideoSheetProps> = ({
  folders,
  videoBlob,
  thumbnailBlob,
  durationMs,
  defaultFolderId,
  onSaveToExisting,
  onSaveToNewFolder,
  onDiscard,
}) => {
  const previewUrl = useBlobUrl(videoBlob);
  const posterUrl = useBlobUrl(thumbnailBlob);

  const nowStr = new Date().toLocaleTimeString('zh-HK', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const [title, setTitle] = useState(`錄影 ${nowStr}`);
  const [mode, setMode] = useState<'existing' | 'new'>(
    folders.length > 0 ? 'existing' : 'new'
  );
  const [selectedFolderId, setSelectedFolderId] = useState<string>(
    defaultFolderId || folders[0]?.id || ''
  );
  const [newFolderName, setNewFolderName] = useState('');
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleConfirm = async () => {
    setSaving(true);
    setErrorMsg(null);
    try {
      const cleanTitle = title.trim() || `錄影 ${nowStr}`;
      if (mode === 'new') {
        const cleanFolder = newFolderName.trim() || `錄影專案 ${nowStr}`;
        await onSaveToNewFolder(cleanFolder, cleanTitle);
      } else if (selectedFolderId) {
        await onSaveToExisting(selectedFolderId, cleanTitle);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? `儲存失敗（片段已保留，可重試）：${err.message}`
          : '儲存失敗（片段已保留，請檢查儲存空間後重試）。'
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="儲存錄影片段">
      <div className="modal-sheet">
        <div className="modal-header">
          <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Video size={18} strokeWidth={1.8} />
            錄影完成 — 揀選存放資料夾
          </h2>
          <button
            type="button"
            className="mini-btn"
            onClick={onDiscard}
            aria-label="放棄此錄影"
          >
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          {errorMsg && (
            <div
              role="alert"
              style={{
                padding: '10px 12px',
                borderRadius: 'var(--r-control)',
                background: 'var(--danger-soft)',
                color: 'var(--danger)',
                fontSize: '0.84rem',
                fontWeight: 550,
              }}
            >
              {errorMsg}
            </div>
          )}
          <div className="video-player-box">
            {previewUrl && (
              <video src={previewUrl} poster={posterUrl} controls playsInline />
            )}
            <span className="video-duration-tag tabular">{formatDuration(durationMs)}</span>
          </div>

          <div>
            <label
              htmlFor="video-title-input"
              style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--muted)', marginBottom: 6 }}
            >
              影片名稱
            </label>
            <input
              id="video-title-input"
              type="text"
              className="input"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="輸入影片名稱"
            />
          </div>

          <div className="segmented" role="tablist">
            <button
              type="button"
              role="tab"
              className="segmented-btn"
              aria-selected={mode === 'existing'}
              disabled={folders.length === 0}
              onClick={() => setMode('existing')}
            >
              存入現有資料夾
            </button>
            <button
              type="button"
              role="tab"
              className="segmented-btn"
              aria-selected={mode === 'new'}
              onClick={() => setMode('new')}
            >
              <FolderPlus size={15} />
              開新資料夾存放
            </button>
          </div>

          {mode === 'existing' ? (
            <div className="folder-choice-list scroller">
              {folders.map((folder) => {
                const selected = folder.id === selectedFolderId;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    className="folder-choice-item"
                    data-selected={selected}
                    onClick={() => setSelectedFolderId(folder.id)}
                  >
                    <span>{folder.name}</span>
                    {selected && <Check size={17} strokeWidth={2.2} />}
                  </button>
                );
              })}
            </div>
          ) : (
            <div>
              <label
                htmlFor="new-folder-name-input"
                style={{ display: 'block', fontSize: '0.8125rem', color: 'var(--muted)', marginBottom: 6 }}
              >
                新資料夾名稱（書本／科目／Project）
              </label>
              <input
                id="new-folder-name-input"
                type="text"
                className="input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder="例如：生物科實驗記錄"
                autoFocus
              />
            </div>
          )}
        </div>

        <div className="modal-footer">
          <button type="button" className="btn btn-danger btn-sm" onClick={onDiscard}>
            放棄片段
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={
              saving ||
              (mode === 'existing' && !selectedFolderId) ||
              (mode === 'new' && !newFolderName.trim())
            }
            onClick={() => void handleConfirm()}
          >
            {saving ? '儲存中…' : '確認儲存'}
          </button>
        </div>
      </div>
    </div>
  );
};
