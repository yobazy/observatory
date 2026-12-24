"""Draw the phone app's icons from the desktop app's (src-tauri/icons/app-icon.svg).

    npm ci && python3 mobile/scripts/icons.py   # from the repo's root; needs Pillow

The desktop icon is a rounded tile with a margin and a shadow, as macOS wants.
A phone cuts the shape itself, so these are the same dome and sky, drawn to all
four edges with the dome larger:

    icon.png                 iOS, and Android before 8
    adaptive-foreground.png  Android: the dome and its ground
    adaptive-background.png  Android: the sky behind them"""

import re
import subprocess
import tempfile
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
ASSETS = ROOT / "mobile" / "assets"
SOURCE = (ROOT / "src-tauri" / "icons" / "app-icon.svg").read_text()

DEFS = re.search(r"<defs>.*?</defs>", SOURCE, re.S).group()
DOME = re.search(r"<!-- the dome, .*?(?=<!-- the ground)", SOURCE, re.S).group()
# Where the dome stands in the source: its middle, and the ground under it.
MIDDLE, FOOT = 512, 790


def sky(stars, bright):
    """The sky to every edge. The glows sit higher than on the desktop, clear of the larger dome."""
    far = "".join(f'<circle cx="{x}" cy="{y}" r="{r}" opacity="{o}"/>' for x, y, r, o in stars)
    x, y, r = bright
    return f"""
  <rect width="1024" height="1024" fill="url(#bg)"/>
  <rect y="-130" width="1024" height="1024" fill="url(#glowA)"/>
  <rect y="-130" width="1024" height="1024" fill="url(#glowB)"/>
  <rect width="1024" height="1024" filter="url(#grain)" opacity="0.045"/>
  <g fill="#e6ecff">{far}</g>
  <circle cx="{x}" cy="{y}" r="{r}" fill="#c9d6ff" opacity="0.22"/>
  <circle cx="{x}" cy="{y}" r="{r * 0.3}" fill="#ffffff"/>"""


def dome(scale, foot):
    """The dome centred, standing on ground that runs off the sides and the bottom."""
    edge = 14 * scale
    return f"""
  <g transform="translate({512 - MIDDLE * scale} {foot - FOOT * scale}) scale({scale})">{DOME}</g>
  <rect y="{foot}" width="1024" height="{1024 - foot}" fill="#141b2e"/>
  <rect y="{foot - edge / 2}" width="1024" height="{edge}" fill="#9db4ff"/>"""


def draw(name, body, mode):
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">{DEFS}{body}</svg>'
    with tempfile.TemporaryDirectory() as tmp:
        (Path(tmp) / "icon.svg").write_text(svg)
        subprocess.run(["npx", "tauri", "icon", f"{tmp}/icon.svg", "-o", tmp, "-p", "1024"], cwd=ROOT, check=True)
        # RGB has no alpha channel, which is how Apple wants an app's icon.
        Image.open(f"{tmp}/1024x1024.png").convert(mode).save(ASSETS / name, optimize=True)


draw(
    "icon.png",
    sky([(170, 190, 9, 1), (320, 120, 6, 0.7), (560, 110, 6, 0.6), (915, 400, 7, 0.7)], (800, 200, 60)) + dome(1.5, 790),
    "RGB",
)
# Android shows the middle two thirds, cut to a circle or a squircle, and may
# slide one layer over the other, so the dome is smaller and the stars closer in.
draw(
    "adaptive-background.png",
    sky([(320, 330, 7, 1), (415, 250, 5, 0.7), (560, 235, 5, 0.6), (800, 470, 6, 0.7)], (700, 310, 42)),
    "RGB",
)
draw("adaptive-foreground.png", dome(1.1, 710), "RGBA")
