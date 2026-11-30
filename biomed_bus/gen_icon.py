#!/usr/bin/env python3.12
"""Generate a professional BiomedBus app icon — DNA double helix + hex badge.
Pure stdlib. Outputs all sizes into an .iconset directory, then iconutil → .icns."""

import math
import os
import struct
import subprocess
import sys
import zlib


def chunk(ctype: str, data: bytes) -> bytes:
    c = ctype.encode() + data
    return struct.pack(">I", len(data)) + c + struct.pack(">I", zlib.crc32(c) & 0xFFFFFFFF)


def create_png(width: int, height: int) -> bytes:
    """Generate a BiomedBus app icon at the given size."""

    # ── color palette ──────────────────────────────────────────
    # Deep space blue bg
    BG_DARK  = (10, 14, 23, 255)
    BG_MID   = (22, 27, 44, 255)
    BG_LIGHT = (30, 38, 58, 255)
    # DNA helix — glowing cyan/teal
    HELIX_A  = (56, 217, 192, 255)   # teal
    HELIX_B  = (88, 166, 255, 255)   # blue
    NODE     = (149, 232, 224, 255)  # bright node
    RUNG     = (56, 217, 192, 120)   # semi-transparent rung
    # Accent ring
    RING     = (56, 217, 192, 60)

    def lerp(a, b, t):
        return tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(4))

    def dist(x1, y1, x2, y2):
        return math.sqrt((x2 - x1) ** 2 + (y2 - y1) ** 2)

    # Center + radius
    cx, cy = width / 2, height / 2
    r = min(width, height) * 0.48
    corner_r = min(width, height) * 0.18  # macOS-style rounded rect

    # Raw pixel data — filter byte 0 per row
    raw = b""

    for y in range(height):
        raw += b"\x00"  # filter: none
        for x in range(width):
            dx, dy = x - cx, y - cy
            d_center = math.sqrt(dx * dx + dy * dy)
            angle = math.atan2(dy, dx)

            # ── rounded-rect mask ─────────────────────────────
            # Check if we're inside the rounded rectangle badge
            hw, hh = r, r
            # Distance to nearest corner
            in_rect = True
            if abs(dx) > hw - corner_r and abs(dy) > hh - corner_r:
                cx_corner = (hw - corner_r) * (1 if dx > 0 else -1)
                cy_corner = (hh - corner_r) * (1 if dy > 0 else -1)
                if dist(x, y, cx + cx_corner, cy + cy_corner) > corner_r:
                    in_rect = False
            elif abs(dx) > hw or abs(dy) > hh:
                in_rect = False

            if not in_rect:
                raw += b"\x00\x00\x00\x00"  # transparent outside badge
                continue

            # ── background gradient ────────────────────────────
            gradient_t = d_center / max(r, 1)
            gradient_t = min(gradient_t, 1.0)
            # Radial gradient: dark center → lighter edge
            bg = lerp(BG_LIGHT, BG_DARK, gradient_t)

            # ── hexagonal grid pattern ─────────────────────────
            # Subtle honeycomb pattern in the background
            hex_scale = max(width / 120, 1.0)
            hx = x / hex_scale
            hy = y / hex_scale
            hex_v = (math.sin(hx * 0.866 + hy * 0.5) * math.cos(hx * 0.866 - hy * 0.5)
                     * math.sin(hy))
            hex_strength = abs(hex_v) * 0.04
            bg = lerp(bg, BG_LIGHT, hex_strength)

            # ── double helix ───────────────────────────────────
            helix_width = r * 0.35
            helix_amp = r * 0.28
            turns = 3.5  # number of full twists
            helix_freq = turns * 2 * math.pi / (r * 1.6)

            # Strand A position (sine wave)
            strand_a_x = cx + math.sin(dy * helix_freq + math.pi / 2) * helix_amp
            strand_a_dist = abs(x - strand_a_x)

            # Strand B position (cosine wave = opposite phase)
            strand_b_x = cx + math.sin(dy * helix_freq - math.pi / 2) * helix_amp
            strand_b_dist = abs(x - strand_b_x)

            # Rung positions (every half-turn)
            rung_spacing = r * 1.6 / turns / 2
            rung_idx = round(dy / rung_spacing)
            rung_y = rung_idx * rung_spacing
            rung_dist_y = abs(dy - rung_y)

            # ── composite rendering ───────────────────────────
            strand_thickness = max(2.5, r * 0.018)
            rung_thickness = max(1.5, r * 0.008)
            node_radius = max(3.0, r * 0.022)

            pixel = bg

            # Draw strands
            alpha_a = 0
            alpha_b = 0
            if strand_a_dist < strand_thickness:
                alpha_a = 1.0 - (strand_a_dist / strand_thickness) ** 2
            if strand_b_dist < strand_thickness:
                alpha_b = 1.0 - (strand_b_dist / strand_thickness) ** 2

            # Draw rungs
            alpha_rung = 0
            if rung_dist_y < rung_thickness:
                a_x = cx + math.sin(rung_y * helix_freq + math.pi / 2) * helix_amp
                b_x = cx + math.sin(rung_y * helix_freq - math.pi / 2) * helix_amp
                left_x = min(a_x, b_x)
                right_x = max(a_x, b_x)
                if left_x <= x <= right_x and rung_dist_y < rung_thickness:
                    alpha_rung = 1.0 - (rung_dist_y / rung_thickness)

            # Draw nodes at strand-rung intersections
            alpha_node = 0
            if rung_dist_y < node_radius:
                if strand_a_dist < node_radius:
                    alpha_node = max(alpha_node, 1.0 - (dist(x, y, strand_a_x, rung_y) / node_radius))
                if strand_b_dist < node_radius:
                    alpha_node = max(alpha_node, 1.0 - (dist(x, y, strand_b_x, rung_y) / node_radius))

            # Blend
            if alpha_node > 0.01:
                pixel = lerp(pixel, NODE, alpha_node)
            elif alpha_rung > 0.01:
                pixel = lerp(pixel, RUNG, alpha_rung)
            if alpha_a > 0.01:
                pixel = lerp(pixel, HELIX_A, alpha_a * 0.85)
            if alpha_b > 0.01:
                pixel = lerp(pixel, HELIX_B, alpha_b * 0.85)

            # ── badge edge ring ───────────────────────────────
            edge_dist = abs(d_center - r * 0.92)
            edge_width = max(1.5, r * 0.015)
            if edge_dist < edge_width and d_center < r:
                alpha_edge = 1.0 - (edge_dist / edge_width)
                pixel = lerp(pixel, RING, alpha_edge * 0.5)

            # ── corner radius dark ring ────────────────────────
            if corner_r > 0 and d_center > r * 0.94:
                pixel = lerp(pixel, BG_DARK, min((d_center - r * 0.94) / (r * 0.06), 1.0) * 0.3)

            # Clamp and output
            r_val = max(0, min(255, int(pixel[0])))
            g_val = max(0, min(255, int(pixel[1])))
            b_val = max(0, min(255, int(pixel[2])))
            a_val = max(0, min(255, int(pixel[3])))
            raw += struct.pack("BBBB", r_val, g_val, b_val, a_val)

    header = b"\x89PNG\r\n\x1a\n"
    ihdr = chunk("IHDR", struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0))
    idat = chunk("IDAT", zlib.compress(raw))
    iend = chunk("IEND", b"")

    return header + ihdr + idat + iend


def main():
    iconset_dir = os.path.expanduser("~/.claude/biomed_bus/BiomedBus.iconset")
    os.makedirs(iconset_dir, exist_ok=True)

    sizes = [
        ("icon_16x16.png", 16),
        ("icon_16x16@2x.png", 32),
        ("icon_32x32.png", 32),
        ("icon_32x32@2x.png", 64),
        ("icon_128x128.png", 128),
        ("icon_128x128@2x.png", 256),
        ("icon_256x256.png", 256),
        ("icon_256x256@2x.png", 512),
        ("icon_512x512.png", 512),
        ("icon_512x512@2x.png", 1024),
    ]

    for fname, size in sizes:
        print(f"  Generating {fname} ({size}×{size})...")
        png_data = create_png(size, size)
        path = os.path.join(iconset_dir, fname)
        with open(path, "wb") as f:
            f.write(png_data)

    print(f"\n  Generated {len(sizes)} PNGs → {iconset_dir}")

    # Convert to .icns using iconutil (macOS built-in)
    icns_path = os.path.expanduser("~/.claude/biomed_bus/BiomedBus.app/Contents/Resources/AppIcon.icns")
    subprocess.run(["iconutil", "-c", "icns", "-o", icns_path, iconset_dir], check=True)
    print(f"  Icon → {icns_path}")

    # Clean up iconset
    import shutil
    shutil.rmtree(iconset_dir)
    print(f"  Cleaned up {iconset_dir}")


if __name__ == "__main__":
    main()
