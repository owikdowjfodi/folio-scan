import math, pathlib, random, subprocess, sys, tempfile, time
from PIL import Image, ImageDraw
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(r"C:\Users\user\OneDrive\桌面\anti\folio-scan")
TMP = pathlib.Path(tempfile.mkdtemp(prefix="folioscan_bed_wood_"))

def draw_paper_content(draw: ImageDraw.ImageDraw, quad_px: list[tuple[int, int]]):
    # Paper sheet (warm/shadowed off-white A4 paper)
    draw.polygon(quad_px, fill=(236, 234, 228))
    tl, tr, br, bl = quad_px
    def pt(u, v):
        top_x = tl[0] + (tr[0] - tl[0]) * u
        top_y = tl[1] + (tr[1] - tl[1]) * u
        bot_x = bl[0] + (br[0] - bl[0]) * u
        bot_y = bl[1] + (br[1] - bl[1]) * u
        return (top_x + (bot_x - top_x) * v, top_y + (bot_y - top_y) * v)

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

def make_wheat_wood_green_bed_scene(path: pathlib.Path, quad_px: list[tuple[int, int]], add_white_pillow: bool = True):
    """Exact user scenario: white A4 paper on wheat wood table + green bed/blanket + white distractor pillow!"""
    w, h = 1000, 1333
    img = Image.new("RGB", (w, h), (206, 176, 132))
    px = img.load()
    rng = random.Random(7)
    # 1. Wheat / light wood desk across most of frame
    for y in range(h):
        grain = int(9 * math.sin(y * 0.05) + 5 * math.sin(y * 0.17))
        for x in range(w):
            v = int(-14 * (x / w) - 10 * (y / h)) + grain + (rng.randint(-3, 3) if (x + y) % 4 == 0 else 0)
            px[x, y] = (
                max(0, min(255, 206 + v)),
                max(0, min(255, 176 + v)),
                max(0, min(255, 132 + v)),
            )

    draw = ImageDraw.Draw(img)
    # 2. Large green bed / folded blanket covering left strip & bottom region!
    draw.polygon([(0, 0), (210, 0), (165, 1333), (0, 1333)], fill=(102, 158, 114))
    draw.polygon([(0, 1080), (1000, 1110), (1000, 1333), (0, 1333)], fill=(86, 144, 102))
    # Blanket folds/creases
    for k in range(4):
        draw.line([(0, 1135 + k * 42), (1000, 1160 + k * 38)], fill=(70, 124, 86), width=9)
    draw.line([(65, 0), (40, 1333)], fill=(84, 138, 96), width=12)

    # 3. White distractor pillow / white bedsheet corner in top-right background!
    if add_white_pillow:
        draw.rounded_rectangle((740, 0, 1000, 220), radius=36, fill=(242, 240, 236))
        draw.rounded_rectangle((0, 0, 130, 180), radius=24, fill=(238, 238, 236))

    # 4. Paper drop shadow & A4 document in center
    shadow_quad = [(x + 7, y + 9) for (x, y) in quad_px]
    draw.polygon(shadow_quad, fill=(148, 126, 94))
    draw_paper_content(draw, quad_px)

    # Add gentle room lighting shadow gradient over bottom-right of whole photo
    px = img.load()
    for y in range(h):
        for x in range(w):
            factor = 1.0 - 0.14 * (x / w) * (y / h)
            r, g, b = px[x, y]
            px[x, y] = (int(r * factor), int(g * factor), int(b * factor))

    img.save(path, "JPEG", quality=92)

def make_desk_photo(path: pathlib.Path, desk_rgb, wood_grain, quad_px, add_finger=False):
    w, h = 1000, 1333
    img = Image.new("RGB", (w, h), desk_rgb)
    px = img.load()
    for y in range(h):
        grain = int(10 * math.sin(y * 0.06)) if wood_grain else 0
        for x in range(w):
            v = int(-15 * (x / w) - 10 * (y / h)) + grain
            px[x, y] = (max(0, min(255, desk_rgb[0] + v)), max(0, min(255, desk_rgb[1] + v)), max(0, min(255, desk_rgb[2] + v)))
    draw = ImageDraw.Draw(img)
    draw.polygon([(x + 8, y + 10) for (x, y) in quad_px], fill=(max(0, desk_rgb[0] - 35), max(0, desk_rgb[1] - 35), max(0, desk_rgb[2] - 35)))
    draw_paper_content(draw, quad_px)
    if add_finger:
        tl, tr, br, bl = quad_px
        fx, fy = (tr[0] + br[0]) / 2, (tr[1] + br[1]) / 2
        draw.ellipse((fx - 45, fy - 24, fx + 95, fy + 24), fill=(214, 164, 132))
    img.save(path, "JPEG", quality=92)

files = [
    TMP / "01_wheat_wood_green_bed_white_pillow.jpg",
    TMP / "02_green_bed_tight_crop.jpg",
    TMP / "03_dark_walnut_desk.jpg",
    TMP / "04_matte_grey_small_a4.jpg",
    TMP / "05_tilted_perspective_a4.jpg",
    TMP / "06_wood_desk_with_finger.jpg",
]
make_wheat_wood_green_bed_scene(files[0], [(235, 195), (815, 185), (835, 1020), (215, 1035)], add_white_pillow=True)
make_wheat_wood_green_bed_scene(files[1], [(225, 210), (795, 175), (845, 1045), (195, 1025)], add_white_pillow=True)
make_desk_photo(files[2], (62, 46, 38), True, [(145, 155), (845, 135), (875, 1140), (125, 1165)], False)
make_desk_photo(files[3], (142, 146, 152), False, [(235, 250), (765, 255), (780, 1020), (220, 1015)], False)
make_desk_photo(files[4], (85, 92, 104), False, [(220, 195), (815, 145), (905, 1120), (115, 1080)], False)
make_desk_photo(files[5], (148, 112, 78), True, [(160, 170), (840, 170), (845, 1140), (155, 1140)], True)

server = subprocess.Popen(
    ["npx", "vite", "preview", "--port", "4176", "--strictPort", "--host", "127.0.0.1"],
    cwd=str(ROOT), stdout=subprocess.PIPE, stderr=subprocess.PIPE, shell=True,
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

        page.goto("http://127.0.0.1:4176/", wait_until="networkidle")
        page.get_by_role("button", name="新建資料夾").click()
        page.locator("input[placeholder*='輸入書名']").fill("小麥木枱加綠床實測")
        page.get_by_role("button", name="建立資料夾").click()
        page.wait_for_timeout(250)

        page.locator("input[type='file']").first.set_input_files([str(f) for f in files])
        page.wait_for_function("document.querySelectorAll('.page-card').length === 6", timeout=30000)
        page.wait_for_timeout(600)
        page.screenshot(path=str(TMP / "grid_6_scenes.png"), full_page=False)

        for i in range(6):
            page.locator(".page-thumb-btn").nth(i).click()
            page.wait_for_timeout(300)
            info = page.locator(".modal-header p").inner_text()
            print(f"SCENE_{i+1}:", info)
            if i == 0:
                page.screenshot(path=str(TMP / "scene1_cropped_result.png"), full_page=False)
                page.get_by_role("button", name="調整裁邊").click()
                page.wait_for_timeout(350)
                page.screenshot(path=str(TMP / "scene1_auto_quad_overlay.png"), full_page=False)
                page.get_by_role("button", name="取消").click()
                page.wait_for_timeout(200)
            page.get_by_role("button", name="完成").click()
            page.wait_for_timeout(180)
        browser.close()
finally:
    server.terminate()
    try:
        server.wait(timeout=5)
    except Exception:
        server.kill()

print("TEST_DIR:", TMP)
print("ERRORS:", len(errors))
if errors:
    for e in errors: print("  -", e)
    sys.exit(1)
