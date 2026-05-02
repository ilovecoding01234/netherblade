#!/usr/bin/env python3
"""
Erstellt einfache PNG-Icons für die Empire Scout Extension.
Benötigt: pip install Pillow
"""

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    print("Pillow nicht gefunden. Installiere mit: pip install Pillow")
    exit(1)

import os

os.makedirs("icons", exist_ok=True)

def create_icon(size):
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)

    # Hintergrund (dunkles Rund)
    margin = size // 10
    draw.ellipse([margin, margin, size - margin, size - margin],
                 fill=(13, 17, 23, 255))

    # Äußerer Ring
    draw.ellipse([margin, margin, size - margin, size - margin],
                 outline=(255, 107, 53, 255), width=max(1, size // 16))

    # Blitz-Symbol (vereinfacht)
    cx, cy = size // 2, size // 2
    s = size * 0.28

    points = [
        (cx + s * 0.1, cy - s * 1.0),   # oben
        (cx - s * 0.3, cy + s * 0.1),   # mitte links
        (cx + s * 0.1, cy + s * 0.1),   # mitte center
        (cx - s * 0.1, cy + s * 1.0),   # unten
        (cx + s * 0.4, cy - s * 0.1),   # mitte rechts
        (cx + s * 0.0, cy - s * 0.1),   # mitte center
    ]

    draw.polygon(points, fill=(255, 107, 53, 255))

    img.save(f"icons/icon{size}.png", "PNG")
    print(f"✓ icons/icon{size}.png erstellt")

for size in [16, 48, 128]:
    create_icon(size)

print("\nAlle Icons erstellt! Lade jetzt die Extension in chrome://extensions/")
