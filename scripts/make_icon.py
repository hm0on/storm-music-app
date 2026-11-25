"""Draws the Storm app icon (1024×1024 PNG) with no dependencies.

Minimal: the pixel bolt from the sidebar logo, one flat amber, on a black macOS-shaped plate.
Regenerate the platform icons after editing:

    python3 scripts/make_icon.py src-tauri/icons/source.png
    pnpm tauri icon src-tauri/icons/source.png
"""
import math
import struct
import sys
import zlib

SIZE = 1024
PLATE = (5, 5, 5)  # the app's --bg
BOLT_COLOR = (0xF0, 0x95, 0x2A)  # the app's --amber
BOLT = ['...###', '..###.', '.###..', '######', '..###.', '.###..', '###...', '##....', '#.....']
CELL = 54  # one logo pixel
GAP = 7  # hairline between pixels, like the ripple grid


def plate_distance(x, y):
    """Signed distance to the macOS Big Sur plate: 824 px rounded square (radius 186), centred."""
    half, r = 412, 186
    dx = max(abs(x + 0.5 - 512) - (half - r), 0)
    dy = max(abs(y + 0.5 - 512) - (half - r), 0)
    return math.hypot(dx, dy) - r


bw, bh = len(BOLT[0]) * CELL - GAP, len(BOLT) * CELL - GAP
bx, by = 512 - bw // 2, 512 - bh // 2


def in_bolt(x, y):
    c, r = (x - bx) // CELL, (y - by) // CELL
    if not (0 <= r < len(BOLT) and 0 <= c < len(BOLT[0])) or BOLT[r][c] != '#':
        return False
    return (x - bx) % CELL < CELL - GAP and (y - by) % CELL < CELL - GAP


rows = []
for y in range(SIZE):
    row = bytearray(b'\x00')  # PNG filter: none
    for x in range(SIZE):
        d = plate_distance(x, y)
        alpha = 0 if d > 1 else (255 if d <= 0 else round(255 * (1 - d)))
        rgb = BOLT_COLOR if alpha and in_bolt(x, y) else PLATE
        row += bytes((*rgb, alpha))
    rows.append(bytes(row))


def chunk(tag, data):
    return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)


with open(sys.argv[1] if len(sys.argv) > 1 else 'icon.png', 'wb') as f:
    f.write(b'\x89PNG\r\n\x1a\n')
    f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0)))
    f.write(chunk(b'IDAT', zlib.compress(b''.join(rows), 9)))
    f.write(chunk(b'IEND', b''))
