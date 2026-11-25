"""Draws the Storm app icon (1024×1024 PNG) with no dependencies.

The pixel bolt from the sidebar logo in amber, on a dark macOS-shaped plate, inside a ring of
dithered pixels like the ripple visualiser. Regenerate the platform icons after editing:

    python3 scripts/make_icon.py src-tauri/icons/source.png
    pnpm tauri icon src-tauri/icons/source.png
"""
import math
import struct
import sys
import zlib

SIZE = 1024
BG_TOP, BG_BOTTOM = (22, 20, 18), (6, 6, 6)
AMBER = [(0x4B, 0x2A, 0x0C), (0x94, 0x52, 0x0F), (0xE4, 0x84, 0x1A), (0xFF, 0xC4, 0x5E)]
BOLT = ['...###', '..###.', '.###..', '######', '..###.', '.###..', '###...', '##....', '#.....']
BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]

px = [[(0, 0, 0, 0)] * SIZE for _ in range(SIZE)]


def blend(x, y, rgb, a):
    if not (0 <= x < SIZE and 0 <= y < SIZE) or a <= 0:
        return
    r0, g0, b0, a0 = px[y][x]
    a = min(1.0, a)
    out_a = a + a0 / 255 * (1 - a)
    if out_a == 0:
        return
    mix = lambda c, c0: (c * a + c0 * (a0 / 255) * (1 - a)) / out_a
    px[y][x] = (round(mix(rgb[0], r0)), round(mix(rgb[1], g0)), round(mix(rgb[2], b0)), round(out_a * 255))


def inside_plate(x, y):
    """macOS Big Sur plate: 824 px rounded square (radius 186) centred on the canvas."""
    half, r = 412, 186
    dx = max(abs(x + 0.5 - 512) - (half - r), 0)
    dy = max(abs(y + 0.5 - 512) - (half - r), 0)
    return math.hypot(dx, dy) - r


# plate with a soft vertical gradient and an amber glow behind the bolt
for y in range(SIZE):
    t = (y - 100) / 824
    base = tuple(BG_TOP[i] + (BG_BOTTOM[i] - BG_TOP[i]) * min(1, max(0, t)) for i in range(3))
    for x in range(SIZE):
        d = inside_plate(x, y)
        if d > 1:
            continue
        cov = min(1.0, 1 - d) if d > 0 else 1.0
        glow = max(0.0, 1 - math.hypot(x - 512, y - 500) / 420) ** 2 * 0.32
        rgb = tuple(min(255, base[i] + glow * (AMBER[2][i] - base[i])) for i in range(3))
        blend(x, y, rgb, cov)

CELL, GAP = 24, 5


def square(cx, cy, size, rgb, alpha=1.0):
    for y in range(cy, cy + size):
        for x in range(cx, cx + size):
            if inside_plate(x, y) < -6:
                blend(x, y, rgb, alpha)


# the ripple: two dithered rings of pixels around the centre
ox = 512 % CELL
for gy in range(SIZE // CELL + 1):
    for gx in range(SIZE // CELL + 1):
        cx, cy = ox + gx * CELL, ox + gy * CELL
        d = math.hypot(cx + CELL / 2 - 512, cy + CELL / 2 - 512)
        level = 0.0
        for radius, width, amp in ((322, 20, 1.0), (384, 16, 0.5)):
            e = abs(d - radius)
            if e < width:
                level = max(level, amp * (1 - e / width))
        if level <= 0:
            continue
        dither = (BAYER[(gy & 3) * 4 + (gx & 3)] + 0.5) / 16
        lv = int(level * 3 + dither)
        if lv <= 0:
            continue
        square(cx, cy, CELL - GAP, AMBER[min(lv, 3) - 1], 0.95)

# the bolt, from the sidebar logo: 6×9 cells, bright at the top, deeper towards the tip
BOLT_CELL = 50
bw, bh = 6 * BOLT_CELL, 9 * BOLT_CELL
bx, by = 512 - bw // 2, 512 - bh // 2
for r, row in enumerate(BOLT):
    for c, ch in enumerate(row):
        if ch != '#':
            continue
        t = r / (len(BOLT) - 1)
        rgb = tuple(round(AMBER[3][i] + (AMBER[2][i] - AMBER[3][i]) * t) for i in range(3))
        x0, y0 = bx + c * BOLT_CELL, by + r * BOLT_CELL
        # a faint halo first, then the crisp pixel
        for y in range(y0 - 10, y0 + BOLT_CELL + 4):
            for x in range(x0 - 10, x0 + BOLT_CELL + 4):
                blend(x, y, AMBER[2], 0.035)
        square(x0, y0, BOLT_CELL - 6, rgb)


def write_png(path):
    raw = b''.join(b'\x00' + b''.join(struct.pack('4B', *p) for p in row) for row in px)
    chunk = lambda tag, data: struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xFFFFFFFF)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n')
        f.write(chunk(b'IHDR', struct.pack('>IIBBBBB', SIZE, SIZE, 8, 6, 0, 0, 0)))
        f.write(chunk(b'IDAT', zlib.compress(raw, 9)))
        f.write(chunk(b'IEND', b''))


write_png(sys.argv[1] if len(sys.argv) > 1 else 'icon.png')
