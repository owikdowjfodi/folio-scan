# FolioScan — 聲控文件掃描（Zero-AI Offline Web / PWA & Android App）

**Live Web App（HTTPS 手機／電腦即開即用）**：https://owikdowjfodi.github.io/folio-scan/  
**Google Play 私隱政策頁面**：https://owikdowjfodi.github.io/folio-scan/privacy.html

FolioScan 係一款參考 Apple 簡潔美學設計嘅 **100% 純本機離線、零 AI、零 API Key** 書本文件掃描與廣東話聲控錄影應用程式。所有影像處理、單一 PDF 合併、錄影與資料夾儲存均於你的裝置本機完成。

---

## 核心功能

- **純本機文件掃描（圖文智能）**：Web Worker 背景處理自動透視矯正、去陰影柔白紙底、清晰黑字，並自動保護彩色插圖／圖表唔會被漂白；支援 `圖文智能` / `純白黑字` / `原彩柔亮` / `原圖` 無損切換。
- **廣東話免提聲控 ＋ 即時語音回饋**：支援「影相／掃描／下一頁」、「重影」、「開始掃描／掃描完成」、「開始錄影／停止錄影」指令，配合合成快門聲與廣東話語音播報（防回音、防否定詞誤觸）。
- **自由調序、插頁自動吞後、頁碼一鍵清空**：支援拖拉／按鍵調整頁次、最前或任意頁前插頁（後面頁碼自動 `+1` 順延）、一鍵清空／隱藏／恢復右下角頁碼、自訂樣式與起始頁碼。
- **單一合併 PDF 匯出**：百頁級本機流暢合併成單一 PDF 下載（可選 `A4` 或 `原頁比例`、可選印唔印頁碼）。
- **專案資料夾 ＋ 聲控錄影**：每個資料夾代表一本書／科目／Project，任何時候都可改名；支援夾內直接開錄自動歸檔，或主頁快速開錄後彈出選單揀夾／即時開新夾儲存。

---

## 本機開發

```bash
npm install
npm run dev
```

建置生產版本並同步到 Android Capacitor 專案：

```bash
npm run build
npx cap sync android
```

---

## Google Play Store 發佈套裝

倉庫已內置完整 Google Play Store 上架所需檔案與指引：

- `android/` — Capacitor 7 Android 原生專案（`com.folioscan.app`，`compileSdkVersion = 36` / `targetSdkVersion = 36`，`android:allowBackup="false"`，已配好 `CAMERA` / `RECORD_AUDIO` 權限、5 級 DPI 圖示及 Release 簽章防呆設定）
- `play-store/GOOGLE_PLAY_RELEASE_GUIDE.md` — 逐步上架指引（Capacitor `.aab` 及 TWA 路線）
- `play-store/STORE_LISTING_ZH_HK_EN.md` — 繁中／英文商店文案
- `play-store/PRIVACY_POLICY.md` & `public/privacy.html` — 雙語私隱政策
- `play-store/DATA_SAFETY_FORM.md` — Data Safety 表單逐題標準答案
- `play-store/assets/` & `play-store/screenshots/` — `512×512` 商店圖示、`1024×500` Feature Graphic 及手機宣傳截圖
