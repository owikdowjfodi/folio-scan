# FolioScan Google Play Store 上架完整指南（香港繁體中文）

本指南介紹如何將 **FolioScan（`com.folioscan.app`）** 發佈至 Google Play Store，並提供**兩條完整路線**：

- **路線一（推薦）：Capacitor 原生 Android `.aab` 打包** — 最適合本機離線優先、零雲端伺服器依賴、原生權限體驗更穩定的發佈方式。
- **路線二（備選）：TWA / Bubblewrap（從已託管的 HTTPS PWA 封裝）** — 適合想透過網頁即時熱更新版本、並已有穩定 HTTPS 網域的情況。

---

## 發佈前共通準備（兩條路線適用）

1. **Google Play 開發者帳戶**
   - 前往 [Google Play Console](https://play.google.com/console) 註冊（一次性費用 USD 25）。
   - **重要新規提醒**：如你使用的是**2023 年 11 月 13 日後建立的新個人開發者帳戶**，上架正式版（Production）前必須完成 **封閉測試（Closed Testing）：連續 14 日、至少 12 名測試員選擇加入** 的門檻，才能申請正式發佈權限。
2. **公開 HTTPS 私隱權政策網址**
   - Google Play 強制要求提供可公開瀏覽的私隱權政策網址。
   - 將專案內 `public/privacy.html`（內容須與 `play-store/PRIVACY_POLICY.md` 一致）部署至你的 HTTPS 網域，例如 `https://your-domain.com/privacy.html`。
   - **切記**把 `support@folioscan.example.com` 換成你真實可收信的聯絡電郵。
3. **產生商店圖示與宣傳圖**
   - 執行腳本：
     ```powershell
     python scripts/generate_play_assets.py
     ```
   - 會自動在 `public/icons/` 與 `play-store/assets/` 產生：
     - `icon-192.png`（192×192）
     - `icon-512.png`（512×512）
     - `icon-maskable-512.png`（512×512，內圈 80% 安全區）
     - `play-icon-512.png`（512×512 Google Play 應用程式圖示）
     - `feature-graphic-1024x500.png`（1024×500 Google Play 專題置頂圖片）
   - 另外準備 **2～8 張真實手機截圖**（建議 5 張，1080×2400 或 1080×1920 PNG/JPEG），可參考 `play-store/STORE_LISTING_ZH_HK_EN.md` 的文案。

---

## 路線一（推薦）：Capacitor Android `.aab` 打包上架

### 步驟 1：安裝本機工具環境
- 安裝 **Node.js LTS**（建議 v20+）
- 安裝 **JDK 17**（例如 Eclipse Temurin 17 或 Android Studio 內建 JBR），並確認環境變數：
  ```powershell
  java -version
  ```
- 安裝 **Android Studio**（建議最新穩定版），於 SDK Manager 安裝：
  - Android SDK Platform 36（專案 `android/variables.gradle` 已預設配置 `compileSdkVersion = 36` 與 `targetSdkVersion = 36`，符合 Google Play 2026 年 8 月 31 日起強制要求）
  - Android SDK Build-Tools
  - Android SDK Command-line Tools

### 步驟 2：建立 Upload Keystore（上傳簽署金鑰）
在專案根目錄執行（**請妥善離線備份 `.jks` 與密碼，遺失會影響更新**）：
```powershell
keytool -genkeypair -v `
  -keystore play-store/folioscan-upload-key.jks `
  -keyalg RSA -keysize 2048 -validity 10000 `
  -alias folioscan-upload
```
> 安全提示：確認 `*.jks`、`*.keystore` 及 `android/keystore.properties` 已加入 `.gitignore`，切勿提交至 Git。

### 步驟 3：建立 `android/keystore.properties`
1. 將 `play-store/keystore.properties.example` 複製到 `android/keystore.properties`。
2. 填入真實的 `storeFile`、`storePassword`、`keyAlias`、`keyPassword`：
   ```properties
   storeFile=../play-store/folioscan-upload-key.jks
   storePassword=你的keystore密碼
   keyAlias=folioscan-upload
   keyPassword=你的key密碼
   ```
3. 確認 `android/app/build.gradle` 讀取 `keystore.properties` 作 `release` 簽署設定。

### 步驟 4：確認 Android 權限與清單設定
檢查 `android/app/src/main/AndroidManifest.xml`：
- 確認包含：
  - `<uses-permission android:name="android.permission.CAMERA" />`
  - `<uses-permission android:name="android.permission.RECORD_AUDIO" />`
  - `<uses-feature android:name="android.hardware.camera" android:required="false" />`
  - `<uses-feature android:name="android.hardware.microphone" android:required="false" />`
- 確認**沒有**不必要權限（例如 `READ_MEDIA_IMAGES`、`READ_MEDIA_VIDEO`、`ACCESS_FINE_LOCATION`、`READ_CONTACTS`）。

### 步驟 5：建置網頁與同步至 Capacitor Android
```powershell
npm run build
npx cap sync android
```
*(若首次加入 Android 平台且尚未有 `android/` 目錄，先執行 `npx cap add android`)*

### 步驟 6：打包簽署版 Release `.aab`
```powershell
cd android
.\gradlew.bat bundleRelease
```
完成後，產出的檔案位於：
```text
android\app\build\outputs\bundle\release\app-release.aab
```

### 步驟 7：上傳至 Google Play Console
1. 建立新應用程式：名稱 `FolioScan 聲控文件掃描`，預設語言選擇 **中文（香港）– zh-HK**，再新增 **英文（美國）– en-US** 翻譯。
2. 啟用 **Google Play App Signing**（官方推薦，可保護簽署金鑰並在遺失 Upload Key 時重設）。
3. 依序完成 **App content（應用程式內容）**：
   - **Privacy Policy**：填入公開 HTTPS 私隱權政策網址。
   - **Data safety**：完全依照 `play-store/DATA_SAFETY_FORM.md` 逐項勾選（所有資料類型皆不收集／不分享）。
   - **Content rating (IARC)**、**Ads（無廣告）**、**Target audience**、**Permissions declarations**：參考 `play-store/STORE_LISTING_ZH_HK_EN.md`。
4. 填寫 **Main store listing（主要商店資訊）**：貼上名稱、簡短說明、完整說明，並上傳 `play-icon-512.png`、`feature-graphic-1024x500.png` 與手機截圖。
5. 依照發佈階段上傳 `.aab`：
   1. **Internal testing（內部測試）**：先讓自己與夥伴在真機安裝，完整實測掃描、護色濾鏡、排序、PDF 匯出、粵語聲控與錄影。
   2. **Closed testing（封閉測試）**：新個人開發者帳戶必須建立封閉測試軌道，邀請至少 **12 名測試員**並持續保留 **14 日**，期間可收集回饋並提交小修更新。
   3. **Production（正式版）**：條件達成並通過 Google 審核後，正式上線。

---

## 路線二（備選）：TWA / Bubblewrap（從 HTTPS PWA 封裝）

如你希望直接託管靜態 `dist/` 並用 Trusted Web Activity 封裝上架：

### 步驟 1：部署 `dist/` 至 HTTPS 網域
- 將專案 `npm run build` 後的 `dist/` 部署至 **Vercel** 或 **Cloudflare Pages**（或其他支援自訂標頭與 HTTPS 的靜態託管）。
- 確認以下網址均可公開存取（HTTP 200）：
  - `https://你的網域/`
  - `https://你的網域/manifest.webmanifest`
  - `https://你的網域/privacy.html`
  - `https://你的網域/icons/icon-512.png`
  - `https://你的網域/icons/icon-maskable-512.png`
  - `https://你的網域/.well-known/assetlinks.json`

### 步驟 2：更新 `twa-manifest.json` 與 `assetlinks.json`
1. 編輯 `play-store/twa-manifest.json`，把 `folioscan.example.com` 換成你的實際網域。
2. 在 Google Play Console 上傳第一次 `.aab` 後，前往 **Test and release → App integrity → App signing**，複製 **App signing key certificate 的 SHA-256 指紋**。
3. 將該 SHA-256 指紋填入 `public/.well-known/assetlinks.json` 的 `REPLACE_WITH_PLAY_APP_SIGNING_SHA256_FINGERPRINT`（**不可留有空白或佔位文字**），重新部署網站。
4. 用瀏覽器打開 `https://你的網域/.well-known/assetlinks.json`，確認 `Content-Type` 為 `application/json` 且內容正確（否則 App 打開會顯示 Chrome 網址列）。

### 步驟 3：安裝 Bubblewrap 並建置 `.aab`
```powershell
npm install -g @bubblewrap/cli
mkdir twa-build
cd twa-build
copy ..\play-store\twa-manifest.json .\twa-manifest.json
bubblewrap update
bubblewrap build
```
*(若尚未建立簽署金鑰，執行 `bubblewrap build` 時會引導或讀取 `signingKey.path`；請與路線一一樣妥善備份 `.jks` 與密碼)*

建置完成後會產生 `app-release-bundle.aab`，其餘 Google Play Console 填寫、測試與發佈步驟與**路線一步驟 7** 相同。

---

## 兩條路線快速比較

| 比較項目 | 路線一：Capacitor（推薦） | 路線二：TWA / Bubblewrap |
|---|---|---|
| 完全離線開機 | ✅ 網頁資源直接打包進 APK/AAB | ⚠️ 首次須連線載入 PWA |
| 獨立 HTTPS 網域需求 | 僅需放 `privacy.html`（可用免費靜態頁） | 整個網站及 `assetlinks.json` 須長期在線 |
| 原生權限與相機穩定度 | ✅ 原生 WebView 容器可控性高 | 視乎用戶裝置 Chrome 版本 |
| 網頁內容免審熱更新 | ❌ 每次改動須重新上版 `.aab` | ✅ 改網站即同步生效 |

---

## 上架前最後驗收清單
- [ ] `com.folioscan.app` 與真機 Android 顯示名稱正確
- [ ] 所有 `.example.com` 佔位電郵與網域均已替換
- [ ] 真機實測：首次拒絕相機／咪高風後不閃退，重新授權後恢復正常
- [ ] 真機實測：連續掃描 10+ 頁、切換濾鏡、拖曳排序、隱藏／顯示頁碼、匯出單一合併 PDF
- [ ] 真機實測：粵語聲控開關與錄影結束後咪高風正常釋放
- [ ] `android/keystore.properties` 與 `*.jks` 已離線備份，未提交至 Git
