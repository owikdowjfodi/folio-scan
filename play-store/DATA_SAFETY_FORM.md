# Google Play Data Safety Form — FolioScan (`com.folioscan.app`)

Use these exact question-by-question answers in **Google Play Console → App content → Data safety** for `FolioScan` (`com.folioscan.app`).

> **Important architectural check before submitting:**  
> Confirm that your production bundle contains zero analytics/ads/crash SDKs, zero backend API endpoints, and zero cloud OCR/AI keys. Note that Google Play defines "collected" as data transmitted **off the user's device** by the app or its integrated SDKs. Data processed strictly on-device in `IndexedDB` and exported only by explicit user action does **not** constitute collection or sharing.

---

## Step 1: Overview Questions

| Play Console Question | Exact Answer | Rationale |
|---|---|---|
| **Does your app collect or share any of the required user data types?** | **No** | Zero developer servers, zero analytics/ads SDKs, zero cloud uploads. All scans, PDFs, videos, thumbnails, and settings stay strictly on-device in local `IndexedDB`. |
| **Is all of the user data collected by your app encrypted in transit?** | *(Not applicable when "No" is selected above)* | No user data is transmitted to developer servers. |
| **Do you provide a way for users to request that their data be deleted?** | *(Not applicable when no accounts / no collected data)* | Users can delete individual pages, videos, or folders in-app, or wipe all local storage in Android Settings / by uninstalling. |
| **Does your app allow users to create an account?** | **No** | FolioScan requires zero sign-up, login, or user accounts. |

---

## Step 2: Data Types Checklist (Confirm All Unchecked)

Because Step 1 is **No**, no data types should be marked as collected or shared:

- Location — **Not collected / Not shared**
- Personal info (Name, Email, User IDs, etc.) — **Not collected / Not shared**
- Financial info — **Not collected / Not shared**
- Health and fitness — **Not collected / Not shared**
- Messages — **Not collected / Not shared**
- Photos and videos — **Not collected / Not shared** *(captured & stored solely on-device in IndexedDB; exported only by user action)*
- Audio files / Voice recordings — **Not collected / Not shared** *(video audio stays inside local recordings on-device; voice commands use the OS/browser built-in speech recognition API only when user-enabled in the foreground)*
- Files and docs — **Not collected / Not shared** *(generated merged PDFs are created locally via `pdf-lib` and saved only where the user chooses)*
- Calendar / Contacts / App activity / Web browsing / App info & performance / Device or other IDs — **Not collected / Not shared**

---

## Step 3: Security & Independent Review Badges (Optional)

| Question | Answer |
|---|---|
| **Has your app been independently validated against a global security standard (e.g. MASA)?** | **No** (unless you later complete a formal independent assessment) |
| **Does your app use UPI / Financial features / etc.?** | **No** |

---

## Step 4: Sensitive Permission Declaration Notes (Play Console → App content)

Use the following concise, accurate explanations if Google Play prompts for permission justifications during review or policy checks:

### 1. Camera (`android.permission.CAMERA`)
- **Core functionality**: Document and single-page book scanning with local live edge detection, perspective correction, illumination normalization, illustration color protection, and local video recording with thumbnails.
- **Data handling**: All frames and captures are processed locally inside the WebView/browser using JavaScript/Canvas workers. Nothing is uploaded to remote servers.
- **User trigger**: Requested only when the user opens the camera scanner or video recorder screen.

### 2. Microphone (`android.permission.RECORD_AUDIO`)
- **Core functionality**:
  1. Recording audio tracks for user-initiated local video capture (`MediaRecorder`).
  2. Hands-free Cantonese (`zh-HK`) voice commands (e.g., shutter capture, start/stop video) when the user explicitly toggles voice control on in the foreground.
- **No background capture**: Microphone is active only while the app is open in the foreground and the user is recording video or has voice control toggled on.
- **Speech recognition disclosure**: Voice commands delegate to the OS/browser's built-in `Web Speech API` (`SpeechRecognition`) rather than any FolioScan server. On devices with an offline Cantonese pack installed, recognition runs offline; otherwise, platform speech processing is governed by the OS/browser provider's privacy terms.

### 3. Photos & Videos / Media Permissions
- **Why broad media permissions are NOT needed**: FolioScan **does not** request `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, or `MANAGE_EXTERNAL_STORAGE`. All scans and videos created inside the app are stored in app-private `IndexedDB`, and PDF exports use standard browser/system save & share intents triggered explicitly by the user.
- **If Play Console asks about Photo and Video Permissions**: Confirm your merged `AndroidManifest.xml` does **not** declare `READ_MEDIA_IMAGES` or `READ_MEDIA_VIDEO` (verify via Android Studio → Merged Manifest before upload).

---

## Step 5: Privacy Policy URL Requirement

Google Play requires a **live, publicly accessible HTTPS Privacy Policy URL** matching `play-store/PRIVACY_POLICY.md` (for example, your hosted `public/privacy.html` page at `https://<your-domain>/privacy.html`). Update the email placeholder `support@folioscan.example.com` with your real support address before submission.

---

## Pre-Submission Audit Checklist
- [ ] `PRIVACY_POLICY.md` / `public/privacy.html` contact email updated from `support@folioscan.example.com`
- [ ] Merged Android manifest confirmed free of `READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `ACCESS_FINE_LOCATION`, `READ_CONTACTS`, and `AD_ID`
- [ ] Network tab verified in Chrome DevTools / Android WebView: zero outbound analytics/API calls during scan, filter, reorder, and PDF export
- [ ] Tested permission denial flow: app remains usable for viewing folders and exporting previously saved PDFs
