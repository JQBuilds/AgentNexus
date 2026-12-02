"""Generate brand and desktop icons from the approved master image."""
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MASTER = ROOT / "docs/design/logo/master/agent-nexus-an-monogram-master-v1.jpg"
BRAND = ROOT / "assets/brand"
BUILD = ROOT / "build"
STROKE = (31, 30, 28)
DOT = (201, 111, 74)


def extract_masks() -> tuple[Image.Image, Image.Image]:
    source = Image.open(MASTER).convert("RGB")
    if source.size != (1024, 1024):
        raise ValueError(f"Expected 1024x1024 master, got {source.size}")
    stroke_mask = Image.new("L", source.size)
    dot_mask = Image.new("L", source.size)
    stroke_pixels, dot_pixels = stroke_mask.load(), dot_mask.load()
    for y in range(source.height):
        for x in range(source.width):
            pixel = source.getpixel((x, y))
            is_dot = 320 <= x <= 460 and 575 <= y <= 715
            color = DOT if is_dot else STROKE
            opacity = max((255 - pixel[channel]) / (255 - color[channel]) for channel in range(3))
            alpha = min(255, max(0, round(opacity * 255)))
            if alpha < 8:
                alpha = 0
            if is_dot:
                dot_pixels[x, y] = alpha
            else:
                stroke_pixels[x, y] = alpha
    return stroke_mask, dot_mask


def colorize(stroke_mask: Image.Image, dot_mask: Image.Image, stroke: tuple, dot: tuple) -> Image.Image:
    image = Image.new("RGBA", stroke_mask.size, (*stroke, 0))
    image.putalpha(stroke_mask)
    dot_image = Image.new("RGBA", dot_mask.size, (*dot, 0))
    dot_image.putalpha(dot_mask)
    return Image.alpha_composite(image, dot_image)


def resize(image: Image.Image, size: int) -> Image.Image:
    return image.resize((size, size), Image.Resampling.LANCZOS)


def main() -> None:
    BRAND.mkdir(parents=True, exist_ok=True)
    BUILD.mkdir(parents=True, exist_ok=True)
    stroke_mask, dot_mask = extract_masks()
    light = colorize(stroke_mask, dot_mask, STROKE, DOT)
    dark = colorize(stroke_mask, dot_mask, (242, 239, 234), (212, 128, 93))
    light.save(BRAND / "logo-master-1024.png")
    light.save(BRAND / "logo-light-1024.png")
    dark.save(BRAND / "logo-dark-1024.png")
    for size in (16, 32, 48, 64, 128, 256, 512):
        resize(light, size).save(BRAND / f"icon-{size}.png")
    for name, image in (("light", light), ("dark", dark)):
        for size in (16, 32):
            resize(image, size).save(BRAND / f"tray-{name}-{size}.png")
    resize(light, 512).save(BUILD / "icon.png")
    resize(light, 256).save(BUILD / "icon-256.png")
    light.save(BUILD / "icon.ico", sizes=[(size, size) for size in (16, 24, 32, 48, 64, 128, 256)])
    resize(light, 32).save(BUILD / "tray.png")
    resize(light, 16).save(BUILD / "tray-16.png")
    light.save(BUILD / "tray.ico", sizes=[(size, size) for size in (16, 24, 32, 48)])


if __name__ == "__main__":
    main()
