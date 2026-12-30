import os, sys, time, subprocess, tempfile, pathlib
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(r"C:\Users\user\OneDrive\桌面\anti\folio-scan")
SHOTS_DIR = ROOT / "play-store" / "screenshots"
SHOTS_DIR.mkdir(parents=True, exist_ok=True)
TMP_DIR = pathlib.Path(tempfile.mkdtemp(prefix="folioscan_verify_"))

def make_sample_book_page(path: pathlib.Path, title: str, page_hint: str, accent_rgb: tuple[int, int, int]):
    """Create a realistic shadowed warm-paper book page with dark text AND a colorful chart illustration."""
    w, h = 900, 1200
    img = Image.new("RGB", (w, h), (225, 218, 204))
    px = img.load()
    # Add uneven desk lamp lighting / warm paper shadow gradient
    for y in range(h):
        for x in range(w):
            # Darker toward bottom-right corner
            shade = int(34 * (x / w) * 0.65 + 28 * (y / h) * 0.55)
            r = max(140, 232 - shade)
            g = max(134, 224 - shade)
            b = max(120, 206 - shade)
            px[x, y] = (r, g, b)

    draw = ImageDraw.Draw(img)
    # Draw crisp dark text lines (simulated typography)
    draw.rectangle((80, 90, 560, 126), fill=(26, 28, 32))
    draw.text((85, 145), f"{title}  [{page_hint}]", fill=(20, 22, 26))
    for i in range(6):
        y = 195 + i * 38
        bar_w = 720 if i % 3 != 2 else 540
        draw.rectangle((80, y, 80 + bar_w, y + 14), fill=(36, 38, 44))

    # Draw a vivid colored chart / illustration box in the middle (MUST NOT be bleached!)
    box = (110, 470, 790, 860)
    draw.rectangle(box, fill=(238, 245, 255), outline=(65, 110, 195), width=4)
    bars = [
        (170, 620, 250, 820, accent_rgb),
        (300, 540, 380, 820, (24, 168, 118)),
        (430, 590, 510, 820, (240, 140, 28)),
        (560, 510, 640, 820, (218, 56, 78)),
    ]
    for bx1, by1, bx2, by2, col in bars:
        draw.rectangle((bx1, by1, bx2, by2), fill=col)

    # More dark text below the diagram
    for i in range(5):
        y = 910 + i * 38
        bar_w = 700 if i < 4 else 420
        draw.rectangle((80, y, 80 + bar_w, y + 14), fill=(32, 34, 40))

    img.save(path, "JPEG", quality=92)

sample_files = [
    TMP_DIR / "book_p3.jpg",
    TMP_DIR / "book_p1.jpg",
    TMP_DIR / "book_p2.jpg",
    TMP_DIR / "book_cover.jpg",
]
make_sample_book_page(sample_files[0], "Chapter 3: Optics", "Orig-3", (20, 115, 230))
make_sample_book_page(sample_files[1], "Chapter 1: Intro", "Orig-1", (35, 125, 240))
make_sample_book_page(sample_files[2], "Chapter 2: Waves", "Orig-2", (15, 100, 215))
make_sample_book_page(sample_files[3], "Book Cover", "Cover", (45, 95, 220))

# Start vite preview server
server = subprocess.Popen(
    ["npx", "vite", "preview", "--port", "4173", "--strictPort", "--host", "127.0.0.1"],
    cwd=str(ROOT),
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    shell=True,
)
time.sleep(2.5)

errors = []
try:
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True)
        except Exception:
            browser = p.chromium.launch(channel="msedge", headless=True)
        context = browser.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
        page = context.new_page()
        page.on("pageerror", lambda err: errors.append(f"PAGEERROR: {err}"))
        page.on("console", lambda msg: errors.append(f"CONSOLE_ERR: {msg.text}") if msg.type == "error" else None)

        page.goto("http://127.0.0.1:4173/", wait_until="networkidle")
        page.wait_for_timeout(400)
        page.screenshot(path=str(TMP_DIR / "01_library_empty_light.png"), full_page=False)

        # 1. Create folder
        page.get_by_role("button", name="新建資料夾").click()
        page.locator("input[placeholder*='輸入書名']").fill("經濟學筆記")
        page.get_by_role("button", name="建立資料夾").click()
        page.wait_for_timeout(300)

        # 2. Rename folder anytime
        page.get_by_role("button", name="修改資料夾名稱").click()
        page.get_by_label("修改資料夾名").fill("微積分與物理圖解")
        page.get_by_role("button", name="儲存").click()
        page.wait_for_timeout(300)
        assert page.locator("h1").inner_text() == "微積分與物理圖解", "Folder rename failed!"

        # 3. Import 3 realistic shadowed book pages with color charts -> runs real local imageWorker!
        file_input = page.locator("input[type='file']").first
        file_input.set_input_files([str(sample_files[0]), str(sample_files[1]), str(sample_files[2])])
        page.wait_for_selector(".page-card", timeout=15000)
        # Wait until all 3 cards rendered
        page.wait_for_function("document.querySelectorAll('.page-card').length === 3", timeout=15000)
        page.wait_for_timeout(500)

        # Verify page number badges: Page 1, Page 2, Page 3
        badges = [el.inner_text() for el in page.locator(".page-number-badge").all()]
        print("INITIAL_BADGES:", badges)
        assert badges == ["Page 1", "Page 2", "Page 3"], f"Unexpected badges: {badges}"

        # 4. Reorder: move #2 up to #1
        page.locator(".page-card").nth(1).get_by_role("button", name="移前一頁").click()
        page.wait_for_timeout(350)

        # 5. Insert a new page at the very front -> all existing page numbers shift down (+1)
        page.get_by_role("button", name="最前插一頁").click()
        page.wait_for_timeout(200)
        insert_input = page.locator("input[type='file']").nth(1)
        insert_input.set_input_files([str(sample_files[3])])
        page.wait_for_function("document.querySelectorAll('.page-card').length === 4", timeout=15000)
        page.wait_for_timeout(500)
        badges_after_insert = [el.inner_text() for el in page.locator(".page-number-badge").all()]
        print("AFTER_FRONT_INSERT_BADGES:", badges_after_insert)
        assert badges_after_insert == ["Page 1", "Page 2", "Page 3", "Page 4"]

        # Capture clean Desktop workspace screenshot
        page.screenshot(path=str(TMP_DIR / "02_workspace_desktop_light.png"), full_page=False)

        # 6. Inspect Page 2 in PageEditorModal to visually verify white-bg + preserved colorful chart!
        page.locator(".page-thumb-btn").nth(1).click()
        page.wait_for_timeout(400)
        page.screenshot(path=str(TMP_DIR / "03_page_editor_smart_filter.png"), full_page=False)
        page.get_by_role("button", name="完成").click()
        page.wait_for_timeout(250)

        # 7. Test one-tap clear all page numbers & restore
        page.get_by_role("button", name="一鍵清空全部頁碼").click()
        page.wait_for_timeout(250)
        assert page.locator(".page-number-badge").count() == 0, "Clear page numbers failed!"
        page.get_by_role("button", name="恢復自動頁碼").click()
        page.wait_for_timeout(250)
        assert page.locator(".page-number-badge").count() == 4, "Restore page numbers failed!"

        # 8. Test Single Merged PDF Export!
        with page.expect_download(timeout=20000) as dl_info:
            page.get_by_role("button", name="合併單一 PDF (4 頁)").click()
        dl = dl_info.value
        pdf_path = TMP_DIR / dl.suggested_filename
        dl.save_as(str(pdf_path))
        pdf_bytes = pdf_path.read_bytes()
        print("EXPORTED_PDF:", dl.suggested_filename, len(pdf_bytes), "bytes, header:", pdf_bytes[:8])
        assert pdf_bytes.startswith(b"%PDF-"), "Exported file is not a valid PDF!"
        assert len(pdf_bytes) > 5000, "Exported PDF suspiciously small!"

        # 9. Test Dark theme + Voice Help + Settings + Back to Library
        page.get_by_role("button", name="切換淺色或深色主題").click()
        page.wait_for_timeout(300)
        page.screenshot(path=str(TMP_DIR / "04_workspace_desktop_dark.png"), full_page=False)
        page.get_by_role("button", name="廣東話聲控指令一覽").click()
        page.wait_for_timeout(250)
        page.screenshot(path=str(TMP_DIR / "05_voice_help_modal.png"), full_page=False)
        page.get_by_role("button", name="明白").click()
        page.wait_for_timeout(200)

        # Back to light & library to check populated library card
        page.get_by_role("button", name="切換淺色或深色主題").click()
        page.get_by_role("button", name="返回資料夾書櫃").click()
        page.wait_for_timeout(350)
        page.screenshot(path=str(TMP_DIR / "06_library_populated_light.png"), full_page=False)

        # 10. Mobile viewport (390x844) check + clean Play Store Phone Screenshots (wait for toast to clear)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(3000)
        overflow_x = page.evaluate("document.documentElement.scrollWidth > window.innerWidth")
        print("MOBILE_OVERFLOW_X:", overflow_x)
        page.screenshot(path=str(SHOTS_DIR / "01_phone_library.png"), full_page=False)
        page.locator(".folder-cover").first.click()
        page.wait_for_timeout(350)
        page.screenshot(path=str(SHOTS_DIR / "02_phone_workspace_pages.png"), full_page=False)
        page.locator(".page-thumb-btn").nth(1).click()
        page.wait_for_timeout(350)
        page.screenshot(path=str(SHOTS_DIR / "03_phone_page_enhance.png"), full_page=False)
        page.get_by_role("button", name="完成").click()
        page.wait_for_timeout(200)
        page.get_by_role("button", name="廣東話聲控指令一覽").click()
        page.wait_for_timeout(250)
        page.screenshot(path=str(SHOTS_DIR / "04_phone_voice_commands.png"), full_page=False)

        browser.close()
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except Exception:
        server.kill()

print("TEMP_SHOTS_DIR:", TMP_DIR)
print("PLAY_SHOTS_DIR:", SHOTS_DIR)
print("CONSOLE_AND_PAGE_ERRORS:", len(errors))
for e in errors:
    print("  -", e)
if errors:
    sys.exit(1)
