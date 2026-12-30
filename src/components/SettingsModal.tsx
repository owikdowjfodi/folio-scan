import React from 'react';
import { Mic, Volume2, X, ShieldCheck } from 'lucide-react';
import type { AppSettings, ScanFilterMode, ThemeMode } from '../types';
import { VOICE_COMMAND_GUIDE } from '../constants/voiceCommands';
import { formatBytes } from '../hooks/useBlobUrl';

interface VoiceHelpSheetProps {
  onClose: () => void;
}

export const VoiceHelpSheet: React.FC<VoiceHelpSheetProps> = ({ onClose }) => (
  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="廣東話聲控指令一覽" onClick={onClose}>
    <div className="modal-sheet wide" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h2 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Mic size={18} />
          廣東話免提語音指令
        </h2>
        <button type="button" className="mini-btn" onClick={onClose} aria-label="關閉">
          <X size={18} />
        </button>
      </div>
      <div className="modal-body">
        <p style={{ margin: 0, fontSize: '0.875rem', color: 'var(--muted)' }}>
          直接用自然廣東話講出以下指令，系統會即時執行並用音效加廣東話語音回饋（毋須任何 AI API Key）：
        </p>
        <div className="command-list">
          {VOICE_COMMAND_GUIDE.map((item) => (
            <div key={item.action} className="command-item">
              <strong>{item.label}</strong>
              <div style={{ fontSize: '0.85rem', color: 'var(--accent-ink)', marginBottom: 4 }}>
                「{[item.primaryPhrase, ...item.aliases].join('」 / 「')}」
              </div>
              <span>{item.description}</span>
            </div>
          ))}
        </div>
      </div>
      <div className="modal-footer">
        <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
          明白
        </button>
      </div>
    </div>
  </div>
);

interface SettingsModalProps {
  settings: AppSettings;
  storageUsage?: { usage: number; quota: number } | null;
  onUpdate: (patch: Partial<AppSettings>) => void;
  onClose: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  settings,
  storageUsage,
  onUpdate,
  onClose,
}) => (
  <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="應用程式設定" onClick={onClose}>
    <div className="modal-sheet" onClick={(e) => e.stopPropagation()}>
      <div className="modal-header">
        <h2>設定</h2>
        <button type="button" className="mini-btn" onClick={onClose} aria-label="關閉">
          <X size={18} />
        </button>
      </div>
      <div className="modal-body">
        <div className="panel-strip" style={{ marginBottom: 0 }}>
          <span style={{ fontSize: '0.9rem', fontWeight: 550 }}>外觀主題</span>
          <div className="segmented">
            {(['light', 'dark', 'system'] as ThemeMode[]).map((t) => (
              <button
                key={t}
                type="button"
                className="segmented-btn"
                aria-selected={settings.theme === t}
                onClick={() => onUpdate({ theme: t })}
              >
                {t === 'light' ? '淺色' : t === 'dark' ? '深色' : '跟隨系統'}
              </button>
            ))}
          </div>
        </div>

        <div className="panel-strip" style={{ marginBottom: 0 }}>
          <span style={{ fontSize: '0.9rem', fontWeight: 550 }}>預設掃描濾鏡</span>
          <select
            className="select-compact"
            value={settings.defaultFilter}
            onChange={(e) => onUpdate({ defaultFilter: e.target.value as ScanFilterMode })}
          >
            <option value="smart">圖文智能（白底黑字＋保插圖）</option>
            <option value="bw">純白黑字</option>
            <option value="vivid">原彩柔亮</option>
            <option value="original">原圖</option>
          </select>
        </div>

        <div className="panel-strip" style={{ marginBottom: 0 }}>
          <span style={{ fontSize: '0.9rem', fontWeight: 550 }}>語音拍攝防手震延遲</span>
          <div className="segmented">
            <button
              type="button"
              className="segmented-btn"
              aria-selected={settings.captureDelayMs === 0}
              onClick={() => onUpdate({ captureDelayMs: 0 })}
            >
              即時 (0s)
            </button>
            <button
              type="button"
              className="segmented-btn"
              aria-selected={settings.captureDelayMs === 800}
              onClick={() => onUpdate({ captureDelayMs: 800 })}
            >
              防手震 (0.8s)
            </button>
          </div>
        </div>

        <div className="panel-strip" style={{ marginBottom: 0, flexDirection: 'column', alignItems: 'stretch', gap: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 550, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Mic size={16} /> 進入鏡頭自動開啟廣東話聲控
            </span>
            <button
              type="button"
              className="toggle-chip"
              data-active={settings.voiceAutoListen}
              onClick={() => onUpdate({ voiceAutoListen: !settings.voiceAutoListen })}
            >
              {settings.voiceAutoListen ? '已開啟' : '已關閉'}
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 550, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Volume2 size={16} /> 廣東話語音回饋 (Reply)
            </span>
            <button
              type="button"
              className="toggle-chip"
              data-active={settings.voiceReplySpeech}
              onClick={() => onUpdate({ voiceReplySpeech: !settings.voiceReplySpeech })}
            >
              {settings.voiceReplySpeech ? '開啟' : '靜音'}
            </button>
          </div>

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <span style={{ fontSize: '0.9rem', fontWeight: 550 }}>快門與提示音效</span>
            <button
              type="button"
              className="toggle-chip"
              data-active={settings.voiceReplySound}
              onClick={() => onUpdate({ voiceReplySound: !settings.voiceReplySound })}
            >
              {settings.voiceReplySound ? '開啟' : '靜音'}
            </button>
          </div>
        </div>

        <div
          style={{
            padding: '12px 14px',
            borderRadius: 'var(--r-control)',
            background: 'var(--stage)',
            fontSize: '0.8125rem',
            color: 'var(--muted)',
            display: 'flex',
            flexDirection: 'column',
            gap: 6,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, color: 'var(--ink)', fontWeight: 600 }}>
            <ShieldCheck size={16} color="var(--success)" />
            100% 本機離線 · 零 AI · 零上傳
          </div>
          <span>所有書頁掃描、單一 PDF 合成與錄影片段均直接儲存於你的裝置本機。</span>
          {storageUsage && (
            <span className="tabular">
              已用本機空間：{formatBytes(storageUsage.usage)} / {formatBytes(storageUsage.quota)}
            </span>
          )}
          <a
            href="./privacy.html"
            target="_blank"
            rel="noreferrer"
            style={{ color: 'var(--accent-ink)', textDecoration: 'underline', marginTop: 2 }}
          >
            檢視私隱政策（Google Play 合規版）
          </a>
        </div>
      </div>
      <div className="modal-footer">
        <button type="button" className="btn btn-primary btn-sm" onClick={onClose}>
          完成
        </button>
      </div>
    </div>
  </div>
);
