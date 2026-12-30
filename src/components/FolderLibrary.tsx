import React, { useState } from 'react';
import {
  Camera,
  FolderOpen,
  FolderPlus,
  Pencil,
  Search,
  Trash2,
  Video,
  FileText,
  Check,
  X,
} from 'lucide-react';
import type { FolderSummary } from '../types';
import { useBlobUrl } from '../hooks/useBlobUrl';

interface FolderCardProps {
  folder: FolderSummary;
  onOpen: (folderId: string) => void;
  onRename: (folderId: string, newName: string) => Promise<void>;
  onDelete: (folderId: string) => Promise<void>;
}

const FolderCard: React.FC<FolderCardProps> = ({
  folder,
  onOpen,
  onRename,
  onDelete,
}) => {
  const coverUrl = useBlobUrl(folder.coverThumbnailBlob);
  const [editing, setEditing] = useState(false);
  const [draftName, setDraftName] = useState(folder.name);

  const commitRename = async () => {
    const trimmed = draftName.trim();
    if (trimmed && trimmed !== folder.name) {
      await onRename(folder.id, trimmed);
    } else {
      setDraftName(folder.name);
    }
    setEditing(false);
  };

  return (
    <article className="folder-card">
      <button
        type="button"
        className="folder-cover"
        onClick={() => onOpen(folder.id)}
        aria-label={`打開資料夾 ${folder.name}`}
      >
        {coverUrl ? (
          <img src={coverUrl} alt={`${folder.name} 封面`} loading="lazy" />
        ) : (
          <div className="folder-cover-empty">
            <FolderOpen size={34} strokeWidth={1.6} />
            <span>未有掃描頁</span>
          </div>
        )}
      </button>

      <div className="folder-meta">
        <div className="folder-info">
          {editing ? (
            <form
              style={{ display: 'flex', gap: 6, alignItems: 'center' }}
              onSubmit={(e) => {
                e.preventDefault();
                void commitRename();
              }}
            >
              <input
                className="input"
                style={{ minHeight: 34, padding: '0 10px', fontSize: '0.875rem' }}
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                autoFocus
                aria-label="修改資料夾名稱"
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setDraftName(folder.name);
                    setEditing(false);
                  }
                }}
              />
              <button
                type="submit"
                className="mini-btn"
                title="儲存名稱"
                aria-label="儲存名稱"
              >
                <Check size={16} />
              </button>
              <button
                type="button"
                className="mini-btn"
                title="取消"
                aria-label="取消"
                onClick={() => {
                  setDraftName(folder.name);
                  setEditing(false);
                }}
              >
                <X size={16} />
              </button>
            </form>
          ) : (
            <button
              type="button"
              className="folder-name-btn"
              onClick={() => onOpen(folder.id)}
              title={folder.name}
            >
              {folder.name}
            </button>
          )}
          <div className="folder-counts tabular">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <FileText size={13} strokeWidth={1.8} />
              {folder.pageCount} 頁
            </span>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
              <Video size={13} strokeWidth={1.8} />
              {folder.videoCount} 段片
            </span>
          </div>
        </div>

        {!editing && (
          <div className="folder-card-actions">
            <button
              type="button"
              className="mini-btn"
              title="改資料夾名"
              aria-label={`修改 ${folder.name} 名稱`}
              onClick={() => {
                setDraftName(folder.name);
                setEditing(true);
              }}
            >
              <Pencil size={15} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="mini-btn danger"
              title="刪除資料夾"
              aria-label={`刪除 ${folder.name}`}
              onClick={() => {
                if (
                  window.confirm(
                    `確定刪除「${folder.name}」同入面全部 ${folder.pageCount} 頁掃描同 ${folder.videoCount} 段錄影？`
                  )
                ) {
                  void onDelete(folder.id);
                }
              }}
            >
              <Trash2 size={15} strokeWidth={1.8} />
            </button>
          </div>
        )}
      </div>
    </article>
  );
};

interface FolderLibraryProps {
  folders: FolderSummary[];
  onOpenFolder: (folderId: string) => void;
  onCreateFolder: (name: string) => Promise<void>;
  onRenameFolder: (folderId: string, name: string) => Promise<void>;
  onDeleteFolder: (folderId: string) => Promise<void>;
  onQuickCapture: (mode: 'scan' | 'video') => void;
}

export const FolderLibrary: React.FC<FolderLibraryProps> = ({
  folders,
  onOpenFolder,
  onCreateFolder,
  onRenameFolder,
  onDeleteFolder,
  onQuickCapture,
}) => {
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState('');

  const filtered = folders.filter((f) =>
    f.name.toLowerCase().includes(query.trim().toLowerCase())
  );

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    await onCreateFolder(trimmed);
    setNewName('');
    setCreating(false);
  };

  return (
    <section aria-label="專案資料夾書櫃">
      <div className="library-toolbar">
        <div className="search-box">
          <Search size={17} strokeWidth={1.8} />
          <input
            type="search"
            className="input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜尋書名、科目或專案資料夾…"
            aria-label="搜尋資料夾"
          />
        </div>

        <div className="toolbar-right">
          <button
            type="button"
            className="btn"
            onClick={() => onQuickCapture('video')}
          >
            <Video size={17} strokeWidth={1.8} />
            聲控錄影
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onQuickCapture('scan')}
          >
            <Camera size={17} strokeWidth={1.8} />
            快速聲控掃描
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setCreating((v) => !v)}
          >
            <FolderPlus size={17} strokeWidth={1.8} />
            新建資料夾
          </button>
        </div>
      </div>

      {creating && (
        <form
          onSubmit={handleCreate}
          className="panel-strip"
          style={{ marginBottom: 20 }}
        >
          <div style={{ flex: '1 1 260px' }}>
            <input
              type="text"
              className="input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="輸入書名、科目或 Project 名稱（之後隨時可以改名）"
              autoFocus
            />
          </div>
          <div className="panel-strip-group">
            <button type="submit" className="btn btn-primary btn-sm" disabled={!newName.trim()}>
              建立資料夾
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setCreating(false);
                setNewName('');
              }}
            >
              取消
            </button>
          </div>
        </form>
      )}

      {filtered.length === 0 ? (
        <div className="empty-panel">
          <FolderOpen size={40} strokeWidth={1.5} color="var(--muted)" />
          <h2>{folders.length === 0 ? '建立你第一個書本或專案資料夾' : '搵唔到相符嘅資料夾'}</h2>
          <p>
            {folders.length === 0
              ? '100% 本機離線運行，無需任何 AI API Key。開一個資料夾開始逐頁掃描成書、自由調整頁序同頁碼、合併單一 PDF，或直接廣東話聲控錄影。'
              : '試下用其他關鍵字搜尋，或者即時開一個新資料夾。'}
          </p>
          <div className="empty-actions">
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setCreating(true)}
            >
              <FolderPlus size={17} strokeWidth={1.8} />
              新建書本資料夾
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => onQuickCapture('video')}
            >
              <Video size={17} strokeWidth={1.8} />
              先錄影，錄完再揀資料夾
            </button>
          </div>
        </div>
      ) : (
        <div className="folder-grid">
          {filtered.map((folder) => (
            <FolderCard
              key={folder.id}
              folder={folder}
              onOpen={onOpenFolder}
              onRename={onRenameFolder}
              onDelete={onDeleteFolder}
            />
          ))}
        </div>
      )}
    </section>
  );
};
