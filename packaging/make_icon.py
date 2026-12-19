"""Generate a multi-resolution Windows .ico file for Labolab."""
from pathlib import Path
from PIL import Image, ImageDraw

out_path = Path(__file__).resolve().parent / "labolab.ico"

img = Image.new("RGBA", (256, 256), (9, 11, 16, 255))
draw = ImageDraw.Draw(img)
draw.rounded_rectangle((12, 12, 244, 244), radius=48, fill=(15, 19, 27, 255), outline=(34, 211, 238, 255), width=12)
pts = [(42, 164), (82, 164), (108, 84), (138, 176), (168, 108), (214, 108)]
draw.line(pts, fill=(16, 185, 129, 255), width=16, joint="curve")
draw.ellipse((98, 74, 118, 94), fill=(34, 211, 238, 255))

img.save(out_path, format="ICO", sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
print(f"Generated {out_path}")
