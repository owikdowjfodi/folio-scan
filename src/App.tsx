import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  HelpCircle,
  Moon,
  ScanText,
  Settings,
  Sun,
} from 'lucide-react';
import {
  DEFAULT_APP_SETTINGS,
  formatPageLabel,
  type AppSettings,
  type CaptureMode,
  type DocumentQuad,
  type FolderRecord,
  type FolderSummary,
  type PageNumberConfig,
  type PdfPageSize,
  type ScanFilterMode,
  type ScanPageRecord,
  type VideoRecord,
} from './types';
import {
  addPage,
  createFolder,
  createFolderAndSaveVideo,
  deleteFolder,
  deletePage,
  deleteVideo,
  estimateStorageUsage,
  getFolder,
  getSettings,
  listFolderSummaries,
  listPagesByFolder,
  listVideosByFolder,
  moveVideoToFolder,
  renameFolder,
  renameVideo,
  reorderPages,
  saveSettings,
  saveVideo,
  updateFolderConfig,
  updatePage,
} from './engine/storage';
import { processScanImage } from './engine/imageProcessor';
import { exportFolderToPdf } from './engine/pdfExporter';
import type { RecordingResult } from './engine/cameraController';
import { FolderLibrary } from './components/FolderLibrary';
import { FolderWorkspace } from './components/FolderWorkspace';
import { StudioCapture } from './components/StudioCapture';
import { PageEditorModal } from './components/PageEditorModal';
import { SaveVideoSheet } from './components/SaveVideoSheet';
import { SettingsModal, VoiceHelpSheet } from './components/SettingsModal';

function resolveEffectiveTheme(theme: AppSettings['theme']): 'light' | 'dark' {
  if (theme === 'dark' || theme === 'light') return theme;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

export const App: React.FC = () => {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [activeFolder, setActiveFolder] = useState<FolderRecord | null>(null);
  const [activeTab, setActiveTab] = useState<'pages' | 'videos'>('pages');
  const [pages, setPages] = useState<ScanPageRecord[]>([]);
  const [videos, setVideos] = useState<VideoRecord[]>([]);

  const [studio, setStudio] = useState<{
    open: boolean;
    mode: CaptureMode;
    folderId?: string;
    insertAtIndex?: number;
  }>({ open: false, mode: 'scan' });

  const [pendingVideo, setPendingVideo] = useState<RecordingResult | null>(null);
  const [inspectingPageId, setInspectingPageId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showVoiceHelp, setShowVoiceHelp] = useState(false);
  const [storageUsage, setStorageUsage] = useState<{ usage: number; quota: number } | null>(null);

  const [pdfProgress, setPdfProgress] = useState<{
    current: number;
    total: number;
    phase: string;
  } | null>(null);
  const [importingCount, setImportingCount] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<number | undefined>(undefined);

  // Track current folder selection and session-captured pages accurately
  const activeFolderIdRef = useRef<string | null>(null);
  const insertCursorRef = useRef<number | undefined>(undefined);
  const quickScanFolderIdRef = useRef<string | undefined>(undefined);
  const sessionCapturedPagesRef = useRef<{ id: string; order: number; folderId: string }[]>([]);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const refreshLibrary = useCallback(async () => {
    const list = await listFolderSummaries();
    setFolders(list);
  }, []);

  const refreshActiveFolder = useCallback(
    async (folderId: string, forceSelect = false) => {
      if (forceSelect) {
        activeFolderIdRef.current = folderId;
      }
      const [folder, folderPages, folderVideos] = await Promise.all([
        getFolder(folderId),
        listPagesByFolder(folderId),
        listVideosByFolder(folderId),
      ]);
      if (folder && activeFolderIdRef.current === folderId) {
        setActiveFolder(folder);
        setPages(folderPages);
        setVideos(folderVideos);
      }
    },
    []
  );

  useEffect(() => {
    void (async () => {
      const [loadedSettings, list] = await Promise.all([
        getSettings(),
        listFolderSummaries(),
      ]);
      setSettings(loadedSettings);
      setFolders(list);
    })();
    return () => window.clearTimeout(toastTimerRef.current);
  }, []);

  // Sync theme to document root & localStorage for zero-FOUC next paint
  useEffect(() => {
    const apply = () => {
      const resolved = resolveEffectiveTheme(settings.theme);
      document.documentElement.setAttribute('data-theme', resolved);
      try {
        localStorage.setItem('folioscan-theme', settings.theme);
      } catch {
        /* ignore private mode storage error */
      }
    };
    apply();
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const listener = () => {
      if (settings.theme === 'system') apply();
    };
    mq?.addEventListener?.('change', listener);
    return () => mq?.removeEventListener?.('change', listener);
  }, [settings.theme]);

  const handleUpdateSettings = async (patch: Partial<AppSettings>) => {
    const next = { ...settings, ...patch };
    setSettings(next);
    await saveSettings(next);
  };

  const handleOpenSettings = async () => {
    setShowSettings(true);
    setStorageUsage(await estimateStorageUsage());
  };

  const handleCreateFolder = async (name: string) => {
    const created = await createFolder(name);
    await refreshLibrary();
    await refreshActiveFolder(created.id, true);
    setActiveTab('pages');
    notify(`已建立資料夾「${created.name}」`);
  };

  const handleOpenFolder = async (folderId: string) => {
    await refreshActiveFolder(folderId, true);
    setActiveTab('pages');
  };

  const handleRenameFolder = async (folderId: string, newName: string) => {
    const updated = await renameFolder(folderId, newName);
    if (activeFolderIdRef.current === folderId) setActiveFolder(updated);
    await refreshLibrary();
    notify(`資料夾已改名為「${updated.name}」`);
  };

  const handleDeleteFolder = async (folderId: string) => {
    await deleteFolder(folderId);
    if (activeFolderIdRef.current === folderId) {
      activeFolderIdRef.current = null;
      setActiveFolder(null);
      setPages([]);
      setVideos([]);
    }
    await refreshLibrary();
    notify('已刪除資料夾');
  };

  const handleUpdatePageNumberConfig = async (patch: Partial<PageNumberConfig>) => {
    if (!activeFolder) return;
    const updated = await updateFolderConfig(activeFolder.id, { pageNumberConfig: patch });
    setActiveFolder(updated);
    await refreshLibrary();
  };

  const ensureTargetFolderForScan = async (): Promise<string> => {
    if (studio.folderId) return studio.folderId;
    if (quickScanFolderIdRef.current) return quickScanFolderIdRef.current;
    const stamp = new Date().toLocaleDateString('zh-HK', {
      month: 'numeric',
      day: 'numeric',
    });
    const created = await createFolder(`掃描書本 ${stamp}`);
    quickScanFolderIdRef.current = created.id;
    await refreshLibrary();
    await refreshActiveFolder(created.id, true);
    return created.id;
  };

  const handleOpenStudio = (mode: CaptureMode, folderId?: string, insertAtIndex?: number) => {
    insertCursorRef.current = insertAtIndex;
    quickScanFolderIdRef.current = undefined;
    sessionCapturedPagesRef.current = [];
    setStudio({ open: true, mode, folderId, insertAtIndex });
  };

  const handleStudioCaptureBlob = async (
    rawBlob: Blob,
    filter: ScanFilterMode,
    quad?: DocumentQuad
  ) => {
    const targetFolderId = await ensureTargetFolderForScan();
    const processed = await processScanImage({
      blob: rawBlob,
      filter,
      quad,
      autoDetectQuad: true,
    });

    const insertIdx = insertCursorRef.current;
    const saved = await addPage(
      targetFolderId,
      {
        filter,
        originalBlob: rawBlob,
        processedBlob: processed.processedBlob,
        thumbnailBlob: processed.thumbnailBlob,
        width: processed.width,
        height: processed.height,
        quad: processed.detectedQuad ?? quad,
        rotation: 0,
      },
      insertIdx
    );

    sessionCapturedPagesRef.current.push({
      id: saved.id,
      order: saved.order,
      folderId: targetFolderId,
    });

    if (insertIdx !== undefined) {
      insertCursorRef.current = saved.order + 1;
    }

    await Promise.all([refreshActiveFolder(targetFolderId), refreshLibrary()]);
    return {
      newPageNumber: saved.order + 1,
      hasIllustration: processed.hasIllustrationRegions,
    };
  };

  const handleStudioRetakeLast = async (): Promise<boolean> => {
    const last = sessionCapturedPagesRef.current.pop();
    if (!last) return false;
    await deletePage(last.id);
    if (insertCursorRef.current !== undefined) {
      insertCursorRef.current = last.order;
    }
    await Promise.all([refreshActiveFolder(last.folderId), refreshLibrary()]);
    return true;
  };

  const handleRecordingComplete = async (result: RecordingResult) => {
    // If started inside a specific folder, save straight into that folder;
    // on failure fall back to SaveVideoSheet so the recording is never lost!
    if (studio.folderId) {
      const nowStr = new Date().toLocaleTimeString('zh-HK', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      try {
        await saveVideo({
          folderId: studio.folderId,
          title: `錄影 ${nowStr}`,
          durationMs: result.durationMs,
          mimeType: result.mimeType,
          videoBlob: result.videoBlob,
          thumbnailBlob: result.thumbnailBlob,
          width: result.width,
          height: result.height,
        });
        await Promise.all([refreshActiveFolder(studio.folderId), refreshLibrary()]);
        setStudio((s) => ({ ...s, open: false }));
        setActiveTab('videos');
        notify('錄影已自動存入目前資料夾');
        return;
      } catch {
        setStudio((s) => ({ ...s, open: false }));
        setPendingVideo(result);
        notify('自動存入失敗，已保留影片，請重新揀選資料夾儲存');
        return;
      }
    }

    // Started from Library Quick Record -> let user choose or create folder!
    setStudio((s) => ({ ...s, open: false }));
    setPendingVideo(result);
  };

  const handleImportFiles = async (files: FileList, insertAtIndex?: number) => {
    if (!activeFolder) return;
    const fileArr = Array.from(files);
    setImportingCount(fileArr.length);
    let cursor = insertAtIndex;
    try {
      for (const file of fileArr) {
        const processed = await processScanImage({
          blob: file,
          filter: activeFolder.defaultFilter,
          autoDetectQuad: true,
        });
        await addPage(
          activeFolder.id,
          {
            filter: activeFolder.defaultFilter,
            originalBlob: file,
            processedBlob: processed.processedBlob,
            thumbnailBlob: processed.thumbnailBlob,
            width: processed.width,
            height: processed.height,
            quad: processed.detectedQuad,
            rotation: 0,
          },
          cursor
        );
        if (cursor !== undefined) cursor += 1;
        setImportingCount((c) => Math.max(0, c - 1));
      }
      await Promise.all([refreshActiveFolder(activeFolder.id), refreshLibrary()]);
      notify(
        insertAtIndex !== undefined
          ? `已喺第 ${insertAtIndex + 1} 頁前插入 ${fileArr.length} 頁，後面頁碼已自動順延`
          : `已掃描並匯入 ${fileArr.length} 頁`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : '匯入掃描失敗');
    } finally {
      setImportingCount(0);
    }
  };

  const handleReorderPages = async (orderedIds: string[]) => {
    if (!activeFolder) return;
    const folderId = activeFolder.id;
    // Optimistic UI update with guaranteed rollback if IndexedDB rejects
    const map = new Map(pages.map((p) => [p.id, p]));
    const optimistic = orderedIds
      .map((id, idx) => {
        const p = map.get(id);
        return p ? { ...p, order: idx } : null;
      })
      .filter((p): p is ScanPageRecord => p !== null);
    setPages(optimistic);
    try {
      await reorderPages(folderId, orderedIds);
      await refreshLibrary();
    } catch (err) {
      await refreshActiveFolder(folderId);
      notify(err instanceof Error ? err.message : '調整次序失敗，已恢復原本排序');
    }
  };

  const handleReprocessPage = async (
    pageId: string,
    filter: ScanFilterMode,
    rotation: 0 | 90 | 180 | 270,
    quadOverride?: { quad: DocumentQuad | undefined; autoDetectQuad?: boolean }
  ) => {
    const target = pages.find((p) => p.id === pageId);
    if (!target || !activeFolder) return;
    const useQuad = quadOverride ? quadOverride.quad : target.quad;
    const autoDetect = quadOverride?.autoDetectQuad ?? false;
    const processed = await processScanImage({
      blob: target.originalBlob,
      filter,
      quad: useQuad,
      rotation,
      autoDetectQuad: autoDetect,
    });
    await updatePage(pageId, {
      filter,
      rotation,
      quad: autoDetect ? processed.detectedQuad : useQuad,
      processedBlob: processed.processedBlob,
      thumbnailBlob: processed.thumbnailBlob,
      width: processed.width,
      height: processed.height,
    });
    await Promise.all([refreshActiveFolder(activeFolder.id), refreshLibrary()]);
  };

  const handleDeletePage = async (pageId: string) => {
    if (!activeFolder) return;
    await deletePage(pageId);
    await Promise.all([refreshActiveFolder(activeFolder.id), refreshLibrary()]);
    notify('已刪除該頁，其餘頁碼已自動重排');
  };

  const handleExportPdf = async (pageSize: PdfPageSize) => {
    if (!activeFolder || pages.length === 0) return;
    try {
      const result = await exportFolderToPdf({
        folder: activeFolder,
        pages,
        pageSize,
        onProgress: (p) => setPdfProgress(p),
      });
      const pdfFile = new File([result.blob], result.filename, { type: 'application/pdf' });
      const isTouchMobile =
        /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [pdfFile] });
      if (isTouchMobile) {
        try {
          await navigator.share({ files: [pdfFile], title: result.filename });
          notify(`已準備分享／儲存單一 PDF：${result.filename}`);
          return;
        } catch (shareErr) {
          if (shareErr instanceof DOMException && shareErr.name === 'AbortError') {
            return;
          }
        }
      }
      const url = URL.createObjectURL(result.blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = result.filename;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      notify(`已匯出單一合併 PDF：${result.filename}（${result.pageCount} 頁）`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'PDF 合併失敗');
    } finally {
      setPdfProgress(null);
    }
  };

  const inspectingIndex = inspectingPageId
    ? pages.findIndex((p) => p.id === inspectingPageId)
    : -1;
  const inspectingPage = inspectingIndex >= 0 ? pages[inspectingIndex] : null;

  const resolvedTheme = resolveEffectiveTheme(settings.theme);

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="topbar-inner">
          <div className="brand-group">
            <div className="brand-mark" aria-hidden="true">
              <ScanText size={19} strokeWidth={2} />
            </div>
            <div>
              <p className="brand-title">FolioScan</p>
              <p className="brand-sub">本機聲控掃描 · 單一 PDF · 零 AI 離線</p>
            </div>
          </div>

          <div className="topbar-actions">
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="廣東話聲控指令一覽"
              aria-label="廣東話聲控指令一覽"
              onClick={() => setShowVoiceHelp(true)}
            >
              <HelpCircle size={19} strokeWidth={1.8} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="切換淺色／深色外觀"
              aria-label="切換淺色或深色主題"
              onClick={() =>
                void handleUpdateSettings({
                  theme: resolvedTheme === 'dark' ? 'light' : 'dark',
                })
              }
            >
              {resolvedTheme === 'dark' ? (
                <Sun size={19} strokeWidth={1.8} />
              ) : (
                <Moon size={19} strokeWidth={1.8} />
              )}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title="設定"
              aria-label="打開設定"
              onClick={() => void handleOpenSettings()}
            >
              <Settings size={19} strokeWidth={1.8} />
            </button>
          </div>
        </div>
      </header>

      <main className="main-container">
        {activeFolder ? (
          <FolderWorkspace
            folder={activeFolder}
            allFolders={folders}
            pages={pages}
            videos={videos}
            activeTab={activeTab}
            onTabChange={setActiveTab}
            onBack={() => {
              activeFolderIdRef.current = null;
              setActiveFolder(null);
              void refreshLibrary();
            }}
            onRenameFolder={(name) => handleRenameFolder(activeFolder.id, name)}
            onUpdatePageNumberConfig={handleUpdatePageNumberConfig}
            onOpenStudio={(mode, insertIdx) =>
              handleOpenStudio(mode, activeFolder.id, insertIdx)
            }
            onImportFiles={handleImportFiles}
            onReorderPages={handleReorderPages}
            onDeletePage={handleDeletePage}
            onInspectPage={(p) => setInspectingPageId(p.id)}
            onExportPdf={handleExportPdf}
            pdfProgress={pdfProgress}
            importingCount={importingCount}
            onRenameVideo={async (vidId, title) => {
              await renameVideo(vidId, title);
              await refreshActiveFolder(activeFolder.id);
              notify('影片已改名');
            }}
            onMoveVideo={async (vidId, targetId) => {
              await moveVideoToFolder(vidId, targetId);
              await Promise.all([refreshActiveFolder(activeFolder.id), refreshLibrary()]);
              notify('已移動錄影片段至所選資料夾');
            }}
            onDeleteVideo={async (vidId) => {
              await deleteVideo(vidId);
              await Promise.all([refreshActiveFolder(activeFolder.id), refreshLibrary()]);
              notify('已刪除錄影片段');
            }}
          />
        ) : (
          <FolderLibrary
            folders={folders}
            onOpenFolder={(id) => void handleOpenFolder(id)}
            onCreateFolder={handleCreateFolder}
            onRenameFolder={handleRenameFolder}
            onDeleteFolder={handleDeleteFolder}
            onQuickCapture={(mode) => handleOpenStudio(mode)}
          />
        )}
      </main>

      {studio.open && (
        <StudioCapture
          initialMode={studio.mode}
          folderName={
            studio.folderId
              ? folders.find((f) => f.id === studio.folderId)?.name ?? activeFolder?.name
              : undefined
          }
          insertAtIndex={studio.insertAtIndex}
          pageCount={
            studio.folderId === activeFolder?.id || quickScanFolderIdRef.current === activeFolder?.id
              ? pages.length
              : 0
          }
          latestThumbBlob={
            (studio.folderId === activeFolder?.id ||
              quickScanFolderIdRef.current === activeFolder?.id) &&
            pages.length > 0
              ? pages[pages.length - 1].thumbnailBlob
              : undefined
          }
          settings={settings}
          defaultFilter={activeFolder?.defaultFilter ?? settings.defaultFilter}
          onCaptureBlob={handleStudioCaptureBlob}
          onRetakeLastPage={handleStudioRetakeLast}
          onRecordingComplete={handleRecordingComplete}
          onOpenVoiceHelp={() => setShowVoiceHelp(true)}
          onClose={() => {
            setStudio((s) => ({ ...s, open: false }));
            void refreshLibrary();
          }}
        />
      )}

      {pendingVideo && (
        <SaveVideoSheet
          folders={folders}
          videoBlob={pendingVideo.videoBlob}
          thumbnailBlob={pendingVideo.thumbnailBlob}
          durationMs={pendingVideo.durationMs}
          defaultFolderId={activeFolder?.id}
          onSaveToExisting={async (folderId, title) => {
            await saveVideo({
              folderId,
              title,
              durationMs: pendingVideo.durationMs,
              mimeType: pendingVideo.mimeType,
              videoBlob: pendingVideo.videoBlob,
              thumbnailBlob: pendingVideo.thumbnailBlob,
              width: pendingVideo.width,
              height: pendingVideo.height,
            });
            setPendingVideo(null);
            await refreshLibrary();
            await refreshActiveFolder(folderId, true);
            setActiveTab('videos');
            notify('錄影已儲存到所選資料夾');
          }}
          onSaveToNewFolder={async (folderName, title) => {
            const { folder } = await createFolderAndSaveVideo(folderName, {
              title,
              durationMs: pendingVideo.durationMs,
              mimeType: pendingVideo.mimeType,
              videoBlob: pendingVideo.videoBlob,
              thumbnailBlob: pendingVideo.thumbnailBlob,
              width: pendingVideo.width,
              height: pendingVideo.height,
            });
            setPendingVideo(null);
            await refreshLibrary();
            await refreshActiveFolder(folder.id, true);
            setActiveTab('videos');
            notify(`已新建「${folder.name}」並儲存錄影`);
          }}
          onDiscard={() => {
            setPendingVideo(null);
            notify('已放棄錄影片段');
          }}
        />
      )}

      {inspectingPage && activeFolder && (
        <PageEditorModal
          page={inspectingPage}
          pageLabel={formatPageLabel(inspectingIndex, pages.length, activeFolder.pageNumberConfig)}
          positionText={`第 ${inspectingIndex + 1} / ${pages.length} 頁`}
          onReprocess={handleReprocessPage}
          onDelete={handleDeletePage}
          onClose={() => setInspectingPageId(null)}
        />
      )}

      {showSettings && (
        <SettingsModal
          settings={settings}
          storageUsage={storageUsage}
          onUpdate={(patch) => void handleUpdateSettings(patch)}
          onClose={() => setShowSettings(false)}
        />
      )}

      {showVoiceHelp && <VoiceHelpSheet onClose={() => setShowVoiceHelp(false)} />}

      {toast && (
        <div className="app-toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}
    </div>
  );
};
