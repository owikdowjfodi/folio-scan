#!/usr/bin/env python3
"""Generate Apple-grade PNG icons and Google Play Store graphics for FolioScan.

Outputs:
  - public/icons/icon-192.png (192x192)
  - public/icons/icon-512.png (512x512)
  - public/icons/icon-maskable-512.png (512x512, safe-zone centered inside 80% circle)
  - play-store/assets/play-icon-512.png (512x512, full-bleed opaque Play Store icon)
  - play-store/assets/feature-graphic-1024x500.png (1024x500 Play Store banner)

Uses Pillow (PIL) with 2x supersampling when installed; automatically falls back
to a pure Python stdlib (zlib + struct) anti-aliased SDF renderer otherwise.
"""

from __future__ import annotations

import math
import os
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_ICONS = ROOT / "public" / "icons"
PLAY_ASSETS = ROOT / "play-store" / "assets"

try:
    from PIL import Image, ImageDraw, ImageFilter, ImageFont

    HAS_PIL = True
except ImportError:
    HAS_PIL = False


def clamp(v: float, lo: float = 0.0, hi: float = 1.0) -> float:
    return lo if v < lo else (hi if v > hi else v)


def lerp(a: float, b: float, t: float) -> float:
    return a + (b - a) * t


def write_png_rgba(path: Path, width: int, height: int, pixels: bytes) -> None:
    """Write raw RGBA bytes (height * width * 4) to a PNG file using stdlib only."""
    path.parent.mkdir(parents=True, exist_ok=True)
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)  # filter type 0 (None)
        raw.extend(pixels[y * stride : (y + 1) * stride])

    def chunk(ctype: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
        return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    compressed = zlib.compress(bytes(raw), level=9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", compressed) + chunk(b"IEND", b"")
    path.write_bytes(png)


def _rounded_rect_sdf(px: float, py: float, cx: float, cy: float, hw: float, hh: float, r: float) -> float:
    qx = abs(px - cx) - hw + r
    qy = abs(py - cy) - hh + r
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def _blend(dst: list[float], r: float, g: float, b: float, a: float) -> None:
    if a <= 0.0:
        return
    inv = 1.0 - a
    dst[0] = dst[0] * inv + r * a
    dst[1] = dst[1] * inv + g * a
    dst[2] = dst[2] * inv + b * a
    dst[3] = min(1.0, dst[3] + a * (1.0 - dst[3]))


def _draw_scanner_mark_stdlib(width: int, height: int, scale: float, cx: float, cy: float, bg_top, bg_bot) -> bytes:
    """Pure stdlib SDF renderer producing crisp anti-aliased FolioScan icon."""
    out = bytearray(width * height * 4)
    sheet_hw = 0.215 * scale
    sheet_hh = 0.275 * scale
    sheet_r = 0.040 * scale

    br_hw = 0.295 * scale
    br_hh = 0.345 * scale
    br_arm = 0.088 * scale
    br_thick = 0.022 * scale
    br_r = 0.011 * scale
    scan_y = cy + 0.02 * scale

    for y in range(height):
        ty = y / max(1, height - 1)
        br = lerp(bg_top[0], bg_bot[0], ty)
        bg = lerp(bg_top[1], bg_bot[1], ty)
        bb = lerp(bg_top[2], bg_bot[2], ty)
        for x in range(width):
            px, py = x + 0.5, y + 0.5
            glow = math.exp(-(((px - cx) ** 2 + (py - (cy - 0.12 * scale)) ** 2) / ((0.72 * scale) ** 2)))
            col = [
                min(255.0, br + 20 * glow),
                min(255.0, bg + 30 * glow),
                min(255.0, bb + 48 * glow),
                1.0,
            ]

            # Subtle radial blue halo behind sheet
            halo = math.exp(-(((px - cx) ** 2 + (py - cy) ** 2) / ((0.44 * scale) ** 2)))
            _blend(col, 0.0, 113.0, 227.0, 0.16 * halo)

            # Soft sheet shadow
            sd_sh = _rounded_rect_sdf(px, py - 0.018 * scale, cx, cy, sheet_hw, sheet_hh, sheet_r)
            if sd_sh < 0.08 * scale:
                sh_a = clamp(1.0 - max(0.0, sd_sh) / (0.08 * scale)) ** 2 * 0.38
                _blend(col, 0.0, 0.0, 0.0, sh_a)

            # White document sheet
            sd = _rounded_rect_sdf(px, py, cx, cy, sheet_hw, sheet_hh, sheet_r)
            sheet_a = clamp(0.5 - sd)
            if sheet_a > 0.0:
                paper_t = clamp((py - (cy - sheet_hh)) / (2.0 * sheet_hh))
                _blend(col, lerp(255.0, 242.0, paper_t), lerp(255.0, 244.0, paper_t), lerp(255.0, 248.0, paper_t), sheet_a)

                # Text lines inside sheet
                for lx_off, ly_off, lw, lh, lc in [
                    (-0.04, -0.155, 0.105, 0.014, (29, 32, 38)),
                    (0.0, -0.10, 0.145, 0.011, (148, 155, 166)),
                    (0.0, -0.055, 0.145, 0.011, (148, 155, 166)),
                ]:
                    lsd = _rounded_rect_sdf(px, py, cx + lx_off * scale, cy + ly_off * scale, lw * scale, lh * scale, lh * scale)
                    la = clamp(0.5 - lsd) * sheet_a
                    if la > 0:
                        _blend(col, lc[0], lc[1], lc[2], la)

                # Miniature illustration block (illustration-preserving color protection nod)
                isd = _rounded_rect_sdf(px, py, cx - 0.068 * scale, cy + 0.125 * scale, 0.072 * scale, 0.056 * scale, 0.016 * scale)
                ia = clamp(0.5 - isd) * sheet_a
                if ia > 0:
                    _blend(col, 224.0, 239.0, 255.0, ia)
                for bx, bh, bc in [
                    (-0.105, 0.022, (0, 113, 227)),
                    (-0.068, 0.036, (18, 165, 148)),
                    (-0.031, 0.028, (240, 140, 46)),
                ]:
                    bsd = _rounded_rect_sdf(px, py, cx + bx * scale, cy + (0.165 - bh) * scale, 0.011 * scale, bh * scale, 0.005 * scale)
                    ba = clamp(0.5 - bsd) * sheet_a
                    if ba > 0:
                        _blend(col, bc[0], bc[1], bc[2], ba)

                # Short caption lines next to chart
                for ly_off, lw in [(0.105, 0.052), (0.145, 0.042)]:
                    rsd = _rounded_rect_sdf(px, py, cx + 0.088 * scale, cy + ly_off * scale, lw * scale, 0.010 * scale, 0.010 * scale)
                    ra = clamp(0.5 - rsd) * sheet_a
                    if ra > 0:
                        _blend(col, 158.0, 165.0, 176.0, ra)

                # Soft scan wash below/above beam
                if py <= scan_y and py >= scan_y - 0.095 * scale:
                    wt = 1.0 - (scan_y - py) / (0.095 * scale)
                    _blend(col, 0.0, 113.0, 227.0, 0.20 * (wt ** 1.6) * sheet_a)

            # Crisp scan beam line
            beam_hw = 0.275 * scale
            beam_d = abs(py - scan_y)
            if abs(px - cx) <= beam_hw + 4.0:
                if beam_d < 0.05 * scale:
                    glow_a = math.exp(-((beam_d / (0.018 * scale)) ** 2)) * 0.45
                    _blend(col, 40.0, 168.0, 255.0, glow_a * clamp((beam_hw + 4 - abs(px - cx)) / 10.0))
                bsd = _rounded_rect_sdf(px, py, cx, scan_y, beam_hw, 0.0105 * scale, 0.0105 * scale)
                ba = clamp(0.5 - bsd)
                if ba > 0:
                    _blend(col, 0.0, 128.0, 255.0, ba)
                csd = _rounded_rect_sdf(px, py, cx, scan_y, beam_hw - 0.01 * scale, 0.004 * scale, 0.004 * scale)
                ca = clamp(0.5 - csd)
                if ca > 0:
                    _blend(col, 145.0, 224.0, 255.0, ca * 0.9)

            # Corner viewfinder brackets
            for sx in (-1.0, 1.0):
                for sy in (-1.0, 1.0):
                    hx_cx = cx + sx * (br_hw - br_arm * 0.5)
                    hx_cy = cy + sy * br_hh
                    vy_cx = cx + sx * br_hw
                    vy_cy = cy + sy * (br_hh - br_arm * 0.5)
                    d1 = _rounded_rect_sdf(px, py, hx_cx, hx_cy, br_arm * 0.5, br_thick * 0.5, br_r)
                    d2 = _rounded_rect_sdf(px, py, vy_cx, vy_cy, br_thick * 0.5, br_arm * 0.5, br_r)
                    ba = clamp(0.5 - min(d1, d2))
                    if ba > 0:
                        _blend(col, 85.0, 207.0, 255.0, ba)

            idx = (y * width + x) * 4
            out[idx] = int(clamp(col[0], 0, 255))
            out[idx + 1] = int(clamp(col[1], 0, 255))
            out[idx + 2] = int(clamp(col[2], 0, 255))
            out[idx + 3] = 255
    return bytes(out)


def _find_font(size: int, bold: bool = False):
    candidates = (
        [
            r"C:\Windows\Fonts\segoeuib.ttf",
            r"C:\Windows\Fonts\arialbd.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
        ]
        if bold
        else [
            r"C:\Windows\Fonts\segoeui.ttf",
            r"C:\Windows\Fonts\arial.ttf",
            "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
        ]
    )
    for fp in candidates:
        if os.path.exists(fp):
            try:
                return ImageFont.truetype(fp, size)
            except OSError:
                continue
    return ImageFont.load_default()


def _make_bg_pil(width: int, height: int, top_rgb=(18, 20, 25), bot_rgb=(28, 32, 40), glow_center=(0.5, 0.35), glow_radius=0.65):
    img = Image.new("RGBA", (width, height))
    px = img.load()
    gcx, gcy = glow_center[0] * width, glow_center[1] * height
    gr2 = (glow_radius * max(width, height)) ** 2
    for y in range(height):
        ty = y / max(1, height - 1)
        br = lerp(top_rgb[0], bot_rgb[0], ty)
        bg = lerp(top_rgb[1], bot_rgb[1], ty)
        bb = lerp(top_rgb[2], bot_rgb[2], ty)
        for x in range(width):
            dx, dy = x - gcx, y - gcy
            glow = math.exp(-((dx * dx + dy * dy) / max(1.0, gr2)))
            px[x, y] = (
                int(min(255, br + 22 * glow)),
                int(min(255, bg + 34 * glow)),
                int(min(255, bb + 54 * glow)),
                255,
            )
    return img


def _compose_scanner_mark_pil(canvas: Image.Image, cx: float, cy: float, scale: float) -> None:
    """Draw supersampled Apple-style FolioScan document mark onto canvas."""
    s = scale
    w, h = canvas.size

    # Blue ambient halo
    halo = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    hd = ImageDraw.Draw(halo)
    hr = 0.33 * s
    hd.ellipse([cx - hr, cy - hr, cx + hr, cy + hr], fill=(0, 113, 227, 52))
    halo = halo.filter(ImageFilter.GaussianBlur(radius=0.095 * s))
    canvas.alpha_composite(halo)

    # Sheet shadow
    sw, sh = 0.215 * s, 0.275 * s
    sr = 0.040 * s
    shadow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.rounded_rectangle([cx - sw, cy - sh + 0.022 * s, cx + sw, cy + sh + 0.022 * s], radius=sr, fill=(0, 0, 0, 125))
    shadow = shadow.filter(ImageFilter.GaussianBlur(radius=0.032 * s))
    canvas.alpha_composite(shadow)

    # White rounded document sheet
    layer = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)
    d.rounded_rectangle([cx - sw, cy - sh, cx + sw, cy + sh], radius=sr, fill=(252, 253, 255, 255))
    # Inner subtle hairline border
    d.rounded_rectangle([cx - sw, cy - sh, cx + sw, cy + sh], radius=sr, outline=(218, 224, 234, 255), width=max(1, int(0.004 * s)))

    # Heading + body bars
    def bar(lx, ly, bw, bh, color):
        d.rounded_rectangle([cx + lx * s, cy + ly * s, cx + (lx + bw) * s, cy + (ly + bh) * s], radius=bh * s * 0.5, fill=color)

    bar(-0.145, -0.175, 0.20, 0.026, (20, 24, 31, 255))
    bar(-0.145, -0.115, 0.29, 0.019, (152, 160, 174, 255))
    bar(-0.145, -0.070, 0.24, 0.019, (176, 183, 194, 255))

    # Color illustration card (nods to soft-white illustration-preserving filter)
    ix0, iy0, ix1, iy1 = cx - 0.145 * s, cy + 0.070 * s, cx + 0.005 * s, cy + 0.188 * s
    d.rounded_rectangle([ix0, iy0, ix1, iy1], radius=0.018 * s, fill=(228, 241, 255, 255))
    for bx, bh, bc in [
        (-0.118, 0.044, (0, 113, 227, 255)),
        (-0.082, 0.074, (18, 165, 148, 255)),
        (-0.046, 0.056, (240, 140, 46, 255)),
    ]:
        d.rounded_rectangle([cx + bx * s, cy + (0.170 - bh) * s, cx + (bx + 0.022) * s, cy + 0.170 * s], radius=0.006 * s, fill=bc)

    bar(0.032, 0.088, 0.113, 0.018, (152, 160, 174, 255))
    bar(0.032, 0.128, 0.095, 0.018, (176, 183, 194, 255))
    bar(0.032, 0.168, 0.072, 0.014, (198, 204, 214, 255))
    canvas.alpha_composite(layer)

    # Scan wash above beam (masked gently inside sheet)
    scan_y = cy + 0.018 * s
    wash = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    wd = ImageDraw.Draw(wash)
    steps = 18
    for i in range(steps):
        frac = i / steps
        y0 = scan_y - (0.095 * s) * (1.0 - frac)
        y1 = scan_y - (0.095 * s) * (1.0 - (i + 1) / steps)
        alpha = int(52 * (frac ** 1.7))
        wd.rectangle([cx - sw, y0, cx + sw, y1], fill=(0, 122, 255, alpha))
    canvas.alpha_composite(wash)

    # Glowing scan beam
    beam_hw = 0.278 * s
    beam_glow = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bgd = ImageDraw.Draw(beam_glow)
    bgd.rounded_rectangle([cx - beam_hw, scan_y - 0.016 * s, cx + beam_hw, scan_y + 0.016 * s], radius=0.016 * s, fill=(40, 175, 255, 160))
    beam_glow = beam_glow.filter(ImageFilter.GaussianBlur(radius=0.018 * s))
    canvas.alpha_composite(beam_glow)

    beam = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    bd = ImageDraw.Draw(beam)
    bd.rounded_rectangle([cx - beam_hw, scan_y - 0.0105 * s, cx + beam_hw, scan_y + 0.0105 * s], radius=0.0105 * s, fill=(0, 122, 255, 255))
    bd.rounded_rectangle([cx - beam_hw + 0.012 * s, scan_y - 0.004 * s, cx + beam_hw - 0.012 * s, scan_y + 0.004 * s], radius=0.004 * s, fill=(165, 232, 255, 240))
    canvas.alpha_composite(beam)

    # Precision corner brackets
    br = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    rd = ImageDraw.Draw(br)
    br_hw, br_hh = 0.295 * s, 0.345 * s
    arm, thick = 0.090 * s, 0.022 * s
    rad = thick * 0.5
    bcol = (85, 207, 255, 255)
    for sx in (-1, 1):
        for sy in (-1, 1):
            x_edge = cx + sx * br_hw
            y_edge = cy + sy * br_hh
            hx0, hx1 = sorted([x_edge + sx * thick * 0.5, x_edge - sx * arm])
            hy0, hy1 = y_edge - thick * 0.5, y_edge + thick * 0.5
            vx0, vx1 = x_edge - thick * 0.5, x_edge + thick * 0.5
            vy0, vy1 = sorted([y_edge + sy * thick * 0.5, y_edge - sy * arm])
            rd.rounded_rectangle([hx0, hy0, hx1, hy1], radius=rad, fill=bcol)
            rd.rounded_rectangle([vx0, vy0, vx1, vy1], radius=rad, fill=bcol)
    canvas.alpha_composite(br)


def render_icon(path: Path, size: int, scale_factor: float = 1.0) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if HAS_PIL:
        ss = size * 2
        img = _make_bg_pil(ss, ss, top_rgb=(19, 21, 26), bot_rgb=(29, 33, 41), glow_center=(0.5, 0.30), glow_radius=0.68)
        _compose_scanner_mark_pil(img, ss * 0.5, ss * 0.5, ss * scale_factor)
        img = img.resize((size, size), Image.Resampling.LANCZOS).convert("RGB")
        img.save(path, format="PNG", optimize=True)
    else:
        data = _draw_scanner_mark_stdlib(size, size, size * scale_factor, size * 0.5, size * 0.5, (19, 21, 26), (29, 33, 41))
        write_png_rgba(path, size, size, data)


def render_feature_graphic(path: Path, width: int = 1024, height: int = 500) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    if HAS_PIL:
        ss_w, ss_h = width * 2, height * 2
        img = _make_bg_pil(ss_w, ss_h, top_rgb=(16, 18, 22), bot_rgb=(25, 29, 36), glow_center=(0.76, 0.48), glow_radius=0.52)

        # Subtle architectural dot grid
        grid = Image.new("RGBA", (ss_w, ss_h), (0, 0, 0, 0))
        gd = ImageDraw.Draw(grid)
        step = 64
        for gx in range(32, ss_w, step):
            for gy in range(32, ss_h, step):
                gd.ellipse([gx - 2, gy - 2, gx + 2, gy + 2], fill=(255, 255, 255, 16))
        img.alpha_composite(grid)

        # Right-side crisp scanner emblem
        _compose_scanner_mark_pil(img, ss_w * 0.76, ss_h * 0.50, ss_h * 0.88)

        # Left-side editorial typography
        badge_font = _find_font(28, bold=True)
        title_font = _find_font(124, bold=True)
        sub_font = _find_font(44, bold=False)
        meta_font = _find_font(30, bold=False)

        lx = 152
        # Subtle translucent pill tag composited cleanly
        pill_layer = Image.new("RGBA", (ss_w, ss_h), (0, 0, 0, 0))
        pd = ImageDraw.Draw(pill_layer)
        pill_box = [lx, 252, lx + 422, 316]
        pd.rounded_rectangle(pill_box, radius=32, fill=(0, 113, 227, 48), outline=(85, 207, 255, 118), width=2)
        pd.text((lx + 34, 284), "100% OFFLINE · ZERO AI", font=badge_font, fill=(116, 214, 255, 255), anchor="lm")
        img.alpha_composite(pill_layer)

        td = ImageDraw.Draw(img)
        td.text((lx, 360), "FolioScan", font=title_font, fill=(255, 255, 255, 255))
        td.text((lx + 4, 524), "Offline Book & PDF Scanner", font=sub_font, fill=(214, 220, 230, 255))
        td.text((lx + 4, 608), "Soft-white filters  ·  Cantonese voice  ·  Local IndexedDB", font=meta_font, fill=(154, 162, 176, 255))

        # Bottom subtle accent rule
        td.rounded_rectangle([lx + 4, 694, lx + 124, 704], radius=5, fill=(0, 113, 227, 255))

        img = img.resize((width, height), Image.Resampling.LANCZOS).convert("RGB")
        img.save(path, format="PNG", optimize=True)
    else:
        # Pure stdlib fallback: clean scanner mark centered on right of 1024x500 banner
        data = _draw_scanner_mark_stdlib(width, height, height * 0.78, width * 0.74, height * 0.50, (16, 18, 22), (25, 29, 36))
        write_png_rgba(path, width, height, data)


def main() -> None:
    backend = "Pillow (2x supersampled)" if HAS_PIL else "pure stdlib PNG fallback"
    print(f"Generating FolioScan Play Store & PWA assets using {backend}...")

    targets = [
        (PUBLIC_ICONS / "icon-192.png", lambda p: render_icon(p, 192, scale_factor=0.92)),
        (PUBLIC_ICONS / "icon-512.png", lambda p: render_icon(p, 512, scale_factor=0.92)),
        # Maskable safe zone: inner 80% circle (diagonal of artwork stays well inside r=0.40)
        (PUBLIC_ICONS / "icon-maskable-512.png", lambda p: render_icon(p, 512, scale_factor=0.72)),
        (PLAY_ASSETS / "play-icon-512.png", lambda p: render_icon(p, 512, scale_factor=0.90)),
        (PLAY_ASSETS / "feature-graphic-1024x500.png", lambda p: render_feature_graphic(p, 1024, 500)),
    ]

    for out_path, fn in targets:
        fn(out_path)
        print(f"  [OK] {out_path.relative_to(ROOT)} ({out_path.stat().st_size:,} bytes)")

    print("Done.")


if __name__ == "__main__":
    main()
