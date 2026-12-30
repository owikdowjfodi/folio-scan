# FolioScan — Architecture & Design Blueprint (Zero-AI Local First)

- **Product**: FolioScan（聲控文件掃描）— Apple-inspired Web/PWA & Google Play Store (Capacitor) Document Scanner & Voice-Controlled Video Recorder.
- **Core Rule**: **100% Zero-AI, 100% Local Offline** — No API keys, no cloud uploads, no server dependency.
- **Package ID**: `com.folioscan.app`

## Visual Direction (Operate Mode — Apple Notes / Files / Camera Craft)
- **Light Theme (Primary Workspace)**:
  - Ground `#fdfdfd` · Stage `#f5f5f7` · Surface `#ffffff` · Hover `#f9f9fb` · Active `#ededf0`
  - Ink `#0d0d0d` · Muted `#636366` · Accent `#0071e3` (text links `#0064c8`) · Destructive `#d92d20` · Recording `#e53935`
- **Dark Theme & Camera Studio Stage**:
  - Ground `#121212` · Stage `#161618` · Surface `#1c1c1e` · Raised `#2a2a2c`
  - Ink `#ffffff` · Muted `#9e9e9e` · Accent `#55cfff`
- **Typography**: `lang="zh-HK"`, Apple system / Noto Sans HK stack, `tabular-nums` on page counts, timers, PDF size.
- **Geometry**: Concentric radii (`16px` outer card / `10px` inner stage), 1px inset hairlines, 44px+ touch targets, `cubic-bezier(.22, 1, .36, 1)` at `150/250/350ms`.

## Module Ownership (User-Approved Multi-Model Division)
1. **Planning & UI Architecture** (`Gemini Neon High`): `src/types.ts`, `ARCHITECTURE.md`, Apple-grade UI components (`src/App.tsx`, `src/styles/tokens.css`, `src/components/*`).
2. **Highest-Difficulty Core Engines** (`GPT-6.3-Astra`):
   - `src/engine/imageWorker.ts` & `src/engine/imageProcessor.ts`: Local document edge detection, perspective warp, soft-white illumination normalization, illustration/diagram color protection mask, 3 presets (`smart` / `bw` / `vivid`) + `original`.
   - `src/engine/storage.ts`: `IndexedDB` persistence for folders, 100+ scan pages (with atomic reorder/insert-before), videos, settings.
   - `src/engine/pdfExporter.ts`: Chunked `pdf-lib` single merged PDF generator with optional vector bottom-right page numbers.
   - `src/engine/voiceController.ts`: Low-latency Cantonese (`zh-HK`) `Web Speech API` state machine + homophone matcher + anti-echo TTS reply (`SpeechSynthesis`) + Web Audio sound effects + mic arbitration.
   - `src/engine/cameraController.ts`: Rear camera high-res capture + live quad preview sampler + `MediaRecorder` video capture + thumbnail generator.
3. **Scaffold & Google Play Store Package** (`Gemini Helium`):
   - Vite + React + TS + Capacitor config (`package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `capacitor.config.ts`, `public/manifest.webmanifest`, `public/sw.js`, `public/privacy.html`, `src/constants/voiceCommands.ts`).
   - Complete Google Play Store release files (`play-store/PRIVACY_POLICY.md`, `play-store/DATA_SAFETY_FORM.md`, `play-store/STORE_LISTING_ZH_HK_EN.md`, `play-store/GOOGLE_PLAY_RELEASE_GUIDE.md`, `play-store/keystore.properties.example`, `play-store/twa-manifest.json`, `public/.well-known/assetlinks.json`, `scripts/generate-play-assets.mjs`).
4. **Joint Check & Acceptance** (`GPT-6.2-Sol` + `Gemini Neon High`): Independent code/edge-case/Play-Store audit + real browser Playwright visual & functional verification.
