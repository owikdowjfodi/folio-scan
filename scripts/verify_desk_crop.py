import math, pathlib, random, subprocess, sys, tempfile, time
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(r"C:\Users\user\OneDrive\桌面\anti\folio-scan")
TMP = pathlib.Path(tempfile.mkdtemp(prefix="folioscan_desk_crop_"))

def make_desk_photo(
    path: pathlib.Path,
    desk_rgb: tuple[int, int, int],
    wood_grain: bool,
    quad_px: list[tuple[int, int]],
    add_finger: bool = False,
):
    """Generate a realistic 1000x1333 photo of an A4 document sitting on a desk."""
    w, h = 1000, 1333
    img = Image.new("RGB", (w, h), desk_rgb)
    px = img.load()
    rng = random.Random(42)
    for y in range(h):
        grain = int(10 * math.sin(y * 0.06) + 6 * math.sin(y * 0.19)) if wood_grain else 0
        for x in range(w):
            v = int(-16 * (x / w) - 12 * (y / h)) + (grain if wood_grain else 0)
            if wood_grain and (x + y) % 5 == 0:
                v += rng.randint(-4, 4)
            px[x, y] = (
                max(0, min(255, desk_rgb[0] + v)),
                max(0, min(255, desk_rgb[1] + v)),
                max(0, min(255, desk_rgb[2] + v)),
            )

    draw = ImageDraw.Draw(img)
    # Soft drop shadow under the paper on the desk
    shadow_quad = [(x + 8, y + 10) for (x, y) in quad_px]
    draw.polygon(shadow_quad, fill=(max(0, desk_rgb[0] - 35), max(0, desk_rgb[1] - 35), max(0, desk_rgb[2] - 35)))

    # Paper sheet (warm off-white A4 paper)
    draw.polygon(quad_px, fill=(236, 231, 220))

    # Helper to map (u, v) in [0,1]^2 onto the paper quad
    tl, tr, br, bl = quad_px
    def pt(u, v):
        top_x = tl[0] + (tr[0] - tl[0]) * u
        top_y = tl[1] + (tr[1] - tl[1]) * u
        bot_x = bl[0] + (br[0] - bl[0]) * u
        bot_y = bl[1] + (br[1] - bl[1]) * u
        return (top_x + (bot_x - top_x) * v, top_y + (bot_y - top_y) * v)

    # Dense printed heading + text lines inside the paper
    for row in range(8):
        v0 = 0.08 + row * 0.042
        v1 = v0 + (0.022 if row == 0 else 0.011)
        u1 = 0.65 if row == 0 else (0.86 if row % 3 != 2 else 0.62)
        draw.polygon([pt(0.1, v0), pt(u1, v0), pt(u1, v1), pt(0.1, v1)], fill=(26, 28, 34))

    # Vivid color chart inside the A4 page
    draw.polygon([pt(0.14, 0.45), pt(0.86, 0.45), pt(0.86, 0.72), pt(0.14, 0.72)], fill=(242, 246, 252), outline=(55, 110, 200))
    colors = [(22, 112, 232), (24, 166, 114), (240, 138, 28), (220, 52, 74)]
    heights = [0.14, 0.21, 0.16, 0.23]
    for idx, (col, bh) in enumerate(zip(colors, heights)):
        u0 = 0.20 + idx * 0.16
        u1 = u0 + 0.10
        v0 = 0.70 - bh
        draw.polygon([pt(u0, v0), pt(u1, v0), pt(u1, 0.70), pt(u0, 0.70)], fill=col)

    for row in range(5):
        v0 = 0.76 + row * 0.038
        v1 = v0 + 0.011
        draw.polygon([pt(0.1, v0), pt(0.84, v0), pt(0.84, v1), pt(0.1, v1)], fill=(32, 34, 40))

    # Optional finger holding right edge of paper
    if add_finger:
        fx, fy = pt(0.98, 0.52)
        draw.ellipse((fx - 45, fy - 24, fx + 95, fy + 24), fill=(214, 164, 132))

    img.save(path, "JPEG", quality=92)

scenarios = [
    ("01_dark_walnut_desk.jpg", (62, 46, 38), True, [(145, 155), (845, 135), (875, 1140), (125, 1165)], False),
    ("02_light_oak_wood_desk.jpg", (184, 148, 108), True, [(170, 180), (835, 175), (850, 1125), (155, 1135)], False),
    ("03_matte_grey_desk_small_a4.jpg", (142, 146, 152), False, [(235, 250), (765, 255), (780, 1020), (220, 1015)], False),
    ("04_tilted_perspective_a4.jpg", (85, 92, 104), False, [(220, 195), (815, 145), (905, 1120), (115, 1080)], False),
    ("05_wood_desk_with_finger.jpg", (148, 112, 78), True, [(160, 170), (840, 170), (845, 1140), (155, 1140)], True),
]

files = []
for name, rgb, grain, quad, finger in scenarios:
    p = TMP / name
    make_desk_photo(p, rgb, grain, quad, finger)
    files.append(p)

server = subprocess.Popen(
    ["npx", "vite", "preview", "--port", "4175", "--strictPort", "--host", "127.0.0.1"],
    cwd=str(ROOT),
    stdout=subprocess.PIPE,
    stderr=subprocess.PIPE,
    shell=True,
)
time.sleep(2.2)

errors = []
try:
    with sync_playwright() as p:
        try:
            browser = p.chromium.launch(channel="chrome", headless=True)
        except Exception:
            browser = p.chromium.launch(channel="msedge", headless=True)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda err: errors.append(f"PAGEERROR: {err}"))
        page.on("console", lambda msg: errors.append(f"CONSOLE_ERR: {msg.text}") if msg.type == "error" else None)

        page.goto("http://127.0.0.1:4175/", wait_until="networkidle")
        page.get_by_role("button", name="新建資料夾").click()
        page.locator("input[placeholder*='輸入書名']").fill("A4枱面自動裁邊實測")
        page.get_by_role("button", name="建立資料夾").click()
        page.wait_for_timeout(250)

        # Import all 5 desk photos through real FolioScan autoDetectQuad + smart pipeline!
        page.locator("input[type='file']").first.set_input_files([str(f) for f in files])
        page.wait_for_function("document.querySelectorAll('.page-card').length === 5", timeout=25000)
        page.wait_for_timeout(600)

        page.screenshot(path=str(TMP / "grid_5_desk_crops.png"), full_page=False)

        # Inspect each page's cropped dimensions & check manual 4-corner editor on page 2
        for i in range(5):
            page.locator(".page-thumb-btn").nth(i).click()
            page.wait_for_timeout(300)
            info = page.locator(".modal-header p").inner_text()
            print(f"SCENARIO_{i+1}:", info)
            if i == 1:
                page.screenshot(path=str(TMP / "oak_desk_cropped_result.png"), full_page=False)
                # Open manual 4-corner crop adjuster to visually verify handles on original desk photo!
                page.get_by_role("button", name="調整裁邊").click()
                page.wait_for_timeout(350)
                page.screenshot(path=str(TMP / "oak_desk_manual_crop_ui.png"), full_page=False)
                page.get_by_role("button", name="取消").click()
                page.wait_for_timeout(200)
            page.get_by_role("button", name="完成").click()
            page.wait_for_timeout(200)

        browser.close()
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except Exception:
        server.kill()

print("DESK_TEST_DIR:", TMP)
print("ERRORS:", len(errors))
for e in errors:
    print("  -", e)
if errors:
    sys.exit(1)
