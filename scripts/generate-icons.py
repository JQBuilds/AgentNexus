"""Generate official Agent Nexus brand icons (ICO, PNG, tray icons) using Pillow.

Independent Agent Nexus emblem: desaturated terracotta orange orbital node-link mark,
high legibility from 16px to 512px, aligned with warm neutral desktop styling.
"""
from __future__ import annotations

import math
from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
BUILD_DIR = ROOT / "build"


def draw_emblem(size: int, *, tray: bool = False) -> Image.Image:
    scale = 4
    w = size * scale
    img = Image.new("RGBA", (w, w), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Palette: desaturated terracotta orange + warm ivory surface
    terracotta = (217, 119, 87, 255)      # #D97757
    terracotta_deep = (176, 86, 56, 255)  # #B05638
    terracotta_soft = (232, 152, 122, 255)
    bg_light = (250, 248, 244, 255)       # #FAF8F4 warm neutral
    border_col = (229, 224, 214, 255)     # #E5E0D6
    ring_col = (217, 119, 87, 235)

    cx = cy = w / 2.0

    if not tray:
        pad = int(w * 0.045)
        radius = int(w * 0.22)
        # Subtle warm squircle tile
        draw.rounded_rectangle(
            [pad, pad, w - pad, w - pad],
            radius=radius,
            fill=bg_light,
            outline=border_col,
            width=max(2, int(w * 0.018)),
        )
        # Inner subtle warm halo
        inner_pad = int(w * 0.085)
        draw.rounded_rectangle(
            [inner_pad, inner_pad, w - inner_pad, w - inner_pad],
            radius=int(w * 0.18),
            fill=(252, 245, 240, 170),
        )
        orbit_r = w * 0.295
        stroke = max(4, int(w * 0.056))
        core_r = w * 0.095
        node_r = w * 0.072
    else:
        # Tray icon: transparent background with bold crisp mark for 16px/32px clarity
        orbit_r = w * 0.34
        stroke = max(4, int(w * 0.092))
        core_r = w * 0.13
        node_r = w * 0.105

    # Primary outer orbital ring
    bbox = [cx - orbit_r, cy - orbit_r, cx + orbit_r, cy + orbit_r]
    draw.ellipse(bbox, outline=ring_col, width=stroke)

    # Three satellite agent nodes at 120-degree intervals (rotated -30 deg for balanced composition)
    angles_deg = [-90, 30, 150]
    nodes: list[tuple[float, float]] = []
    for deg in angles_deg:
        rad = math.radians(deg)
        nx = cx + orbit_r * math.cos(rad)
        ny = cy + orbit_r * math.sin(rad)
        nodes.append((nx, ny))

    # Connecting collaboration spokes from center hub to each agent node
    spoke_w = max(3, int(stroke * 0.72))
    for nx, ny in nodes:
        draw.line([(cx, cy), (nx, ny)], fill=terracotta_soft if not tray else terracotta, width=spoke_w)

    # Draw subtle background cutouts behind nodes for crisp separation on app icon
    for idx, (nx, ny) in enumerate(nodes):
        if not tray:
            halo_r = node_r * 1.42
            draw.ellipse([nx - halo_r, ny - halo_r, nx + halo_r, ny + halo_r], fill=bg_light)
        col = terracotta_deep if idx == 0 else terracotta
        draw.ellipse([nx - node_r, ny - node_r, nx + node_r, ny + node_r], fill=col)

    # Central Nexus hub
    if not tray:
        hub_halo = core_r * 1.45
        draw.ellipse([cx - hub_halo, cy - hub_halo, cx + hub_halo, cy + hub_halo], fill=bg_light)
    draw.ellipse([cx - core_r, cy - core_r, cx + core_r, cy + core_r], fill=terracotta_deep)
    inner_dot = core_r * 0.42
    draw.ellipse(
        [cx - inner_dot, cy - inner_dot, cx + inner_dot, cy + inner_dot],
        fill=bg_light if not tray else (255, 252, 248, 255),
    )

    return img.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    BUILD_DIR.mkdir(parents=True, exist_ok=True)

    icon_512 = draw_emblem(512, tray=False)
    icon_512.save(BUILD_DIR / "icon.png", format="PNG")

    icon_256 = draw_emblem(256, tray=False)
    icon_256.save(BUILD_DIR / "icon-256.png", format="PNG")

    ico_sizes = [16, 24, 32, 48, 64, 128, 256]
    ico_frames = [draw_emblem(s, tray=(s <= 24)) for s in ico_sizes]
    ico_frames[-1].save(
        BUILD_DIR / "icon.ico",
        format="ICO",
        sizes=[(s, s) for s in ico_sizes],
        append_images=ico_frames[:-1],
    )

    tray_32 = draw_emblem(32, tray=True)
    tray_32.save(BUILD_DIR / "tray.png", format="PNG")
    tray_16 = draw_emblem(16, tray=True)
    tray_16.save(BUILD_DIR / "tray-16.png", format="PNG")
    tray_32.save(
        BUILD_DIR / "tray.ico",
        format="ICO",
        sizes=[(16, 16), (24, 24), (32, 32)],
        append_images=[draw_emblem(24, tray=True), tray_16],
    )

    print("Generated icons in", BUILD_DIR)
    for name in ("icon.png", "icon-256.png", "icon.ico", "tray.png", "tray-16.png", "tray.ico"):
        p = BUILD_DIR / name
        print(f"  {name}: {p.stat().st_size} bytes")


if __name__ == "__main__":
    main()
