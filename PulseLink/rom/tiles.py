"""Compile original 2-bit widgets to CGB tiles. No host fonts or graphics libs."""
from math import cos, pi

# 5 by 7 glyphs, one hex digit pair per row.
FONT = {
    'A':'0e11111f111111', 'B':'1e11111e11111e', 'C':'0f10101010100f',
    'D':'1e11111111111e', 'E':'1f10101e10101f', 'F':'1f10101e101010',
    'G':'0f10101711110f', 'H':'1111111f111111', 'I':'0e04040404040e',
    'J':'0702020212120c', 'K':'11121418141211', 'L':'1010101010101f',
    'M':'111b1515111111', 'N':'11191515131111', 'O':'0e11111111110e',
    'P':'1e11111e101010', 'Q':'0e11111115120d', 'R':'1e11111e141211',
    'S':'0f10100e01011e', 'T':'1f040404040404', 'U':'1111111111110e',
    'V':'11111111110a04', 'W':'1111111515150a', 'X':'11110a040a1111',
    'Y':'11110a04040404', 'Z':'1f01020408101f',
    '0':'0e11131519110e', '1':'040c040404040e', '2':'1e01010e10101f',
    '3':'1e01010e01011e', '4':'02060a121f0202', '5':'1f10101e01011e',
    '6':'0e10101e11110e', '7':'1f010204080808', '8':'0e11110e11110e',
    '9':'0e11110f01010e', '/':'01010204081010', '.':'00000000000c0c',
    ' ':'00000000000000', '<':'01020408040201', '>':'10080402040810',
    '^':'00040e1f000000', 'v':'00001f0e040000',
}

# The first entry in every background palette matches the surrounding case.
NAVY, PAPER, MINT, CORAL, SLATE = '101428', 'f8f8e8', '50f0c0', 'ff8868', '303858'
PALE = '98a8c8'
PALETTES = [
    (NAVY, SLATE, MINT, PAPER), (NAVY, SLATE, CORAL, PAPER),
    (NAVY, '182c40', '285068', MINT), (NAVY, SLATE, PALE, PAPER),
    (NAVY, '087868', MINT, PAPER), (NAVY, 'a04048', CORAL, PAPER),
    (NAVY, '303858', '485878', PALE), (NAVY, SLATE, 'ffd070', PAPER)
]


def color(hexcode):
    r, g, b = bytes.fromhex(hexcode)
    return (r >> 3) | ((g >> 3) << 5) | ((b >> 3) << 10)


def pack(lines):
    bits = []
    for row in lines:
        for plane in (0, 1):
            bits.append(sum(((c >> plane) & 1) << (7 - x) for x, c in enumerate(row)))
    return bytes(bits)


class Canvas:
    def __init__(self, width, height):
        self.pixels = [bytearray(width) for _ in range(height)]

    def rect(self, x, y, w, h, color, radius=0):
        for i in range(h):
            inset = max(0, radius - min(i, h - 1 - i))
            self.pixels[y+i][x+inset:x+w-inset] = bytes([color]) * (w - inset * 2)

    def label(self, x, y, text, color, bold=False):
        for char in text:
            for dy, mask in enumerate(bytes.fromhex(FONT[char])):
                for dx in range(5):
                    if mask & (16 >> dx):
                        self.rect(x+dx, y+dy, 1+bold, 1, color)
            x += 6 + bold

    def tiles(self):
        for y in range(0, len(self.pixels), 8):
            for x in range(0, len(self.pixels[0]), 8):
                yield pack(row[x:x+8] for row in self.pixels[y:y+8])


def trace(mode, t):
    if mode == 0:
        return 1
    if mode == 1:
        return int(t < .5)
    if mode == 2:
        return (1 - cos(t * 2 * pi)) / 2
    return int(t < .15 or .3 <= t < .45)


def scope(mode):
    p = Canvas(144, 40)
    p.rect(0, 0, 144, 40, 1, 4)
    p.rect(0, 34, 144, 6, 1)
    for x in range(8, 137, 4):
        for y in range(4, 38, 4):
            if x % 16 == 8 or y == 20:
                p.pixels[y][x] = 2
    for x in range(8, 137, 16):
        p.rect(x, 2, 1, 2, 2)
        p.rect(x, 36, 1, 2, 2)
    heights = [round(31 - trace(mode, (i % 64) / 64) * 23) for i in range(128)]
    for i, y in enumerate(heights):
        prev = heights[i-1] if i else y
        x = i + 8
        for j in range(y+2, 33):
            if (j + x) % 4 == 0:
                p.pixels[j][x] = 2
        p.rect(x, min(prev, y), 1, abs(prev-y)+2, 3)
    return p, heights


def generate(path):
    tiles = {bytes(16): 0}  # clear tile for the border and unused VRAM
    code = []

    def data(name, values, ctype='uint8_t'):
        values = list(values)
        code.append(f'static const {ctype} {name}[] = {{')
        for i in range(0, len(values), 20):
            code.append('    ' + ','.join(map(str, values[i:i+20])) + ',')
        code.append('};')

    def group(name, x, y, variants):
        # Each variant has a tile map followed by its attribute map.
        result = []
        w, h = len(variants[0][0].pixels[0]) // 8, len(variants[0][0].pixels) // 8
        for p, palette in variants:
            ids = [tiles.setdefault(tile, len(tiles)) for tile in p.tiles()]
            assert len(ids) == w*h
            result.extend(i & 255 for i in ids)
            result.extend(palette | ((i >> 8) * 8) for i in ids)
        data(name + '_map', result)
        code.append(f'static const Block {name} = {{{x},{y},{w},{h},{name}_map}};')

    data('colors', (color(c) for pal in PALETTES for c in pal), 'uint16_t')
    p = Canvas(88, 24)
    for x, h in enumerate([3, 7, 15, 9, 5]):
        p.rect(3*x, 12 - h//2, 2, h, 2)
    p.label(19, 9, 'PULSE', 3, True)
    p.label(54, 9, 'LINK', 2, True)
    group('brand', 1, 0, [(p, 0)])

    badges = []
    for title, palette in [('OFFLINE', 3), ('SIM', 7), ('LIVE', 0)]:
        p = Canvas(56, 24)
        left = 56 - len(title)*6 - 9
        p.rect(left, 10, 5, 5, 2, 1)
        p.label(left+9, 9, title, 2)
        badges.append((p, palette))
    group('badge', 12, 0, badges)

    graphs, names, dots = [], [], []
    for i, name in enumerate(['STEADY', 'PULSE', 'WAVE', 'DOUBLE']):
        p, heights = scope(i)
        graphs.append((p, 2))
        dots += heights
        p = Canvas(80, 16)
        p.rect(0, 0, 80, 16, 1, 3)
        p.rect(0, 0, 80, 8, 1)
        p.rect(74, 0, 6, 16, 1)
        p.label(6, 4, '<', 2, True)
        p.label(68, 4, '>', 2, True)
        p.label(40-len(name)*7//2, 4, name, 3, True)
        names.append((p, 0))
    group('graph', 1, 3, graphs)
    group('pattern', 1, 8, names)
    data('dot_y', dots)
    speeds = []
    for rate in ['0.5X', '1X', '2X']:
        p = Canvas(64, 16)
        p.rect(0, 0, 64, 16, 1, 3)
        p.rect(0, 0, 64, 8, 1)
        p.rect(0, 0, 6, 16, 1)
        p.rect(0, 3, 1, 10, 0)
        p.label(7, 4, 'SEL', 2)
        p.label(58-len(rate)*7, 4, rate, 3, True)
        speeds.append((p, 3))
    group('speed', 11, 8, speeds)

    p = Canvas(96, 16)
    p.label(0, 5, 'LEVEL', 3, True)
    p.label(40, 3, '^', 2, True)
    p.label(40, 8, 'v', 2, True)
    group('caption', 1, 10, [(p, 0)])
    meters, values = [], []
    for level in range(1, 11):
        p = Canvas(48, 16)
        p.label(13, 5, f'{level:2}', 2, True)
        p.label(28, 5, '/10', 3, True)
        values.append((p, 0))
        p = Canvas(144, 16)
        for i in range(10):
            x = round(i*14.6)
            width = round((i+1)*14.6) - x - 2
            p.rect(x, 1, width, 13, 2 if i < level else 1, 2)
            if i < level:
                p.rect(x+2, 2, width-4, 1, 3)
        meters.append((p, 0))
    group('value', 13, 10, values)
    group('meter', 1, 12, meters)

    def key(letter, title, w, palette, lit=False):
        p = Canvas(w, 32)
        p.rect(0, 5, w, 21, 1, 4)
        p.rect(0, 4, w, 20, 2 if lit else 1, 4)
        p.rect(4, 7, 14, 14, 0 if lit else 2, 4)
        p.label(8, 10, letter, 2 if lit else 0, True)
        p.label(23, 10, title, 0 if lit else 3, True)
        return p, palette

    group('pulse_key', 1, 14, [key('A', 'PULSE', 64, 0), key('A', 'PULSE', 64, 4, True)])
    group('toggle_key', 10, 14, [key('B', 'TOGGLE', 72, 1), key('B', 'TOGGLE', 72, 5, True)])

    # Bright dot in its own object tile. With signed background addressing,
    # object tile zero does not overlap background patterns.
    p = Canvas(8, 8)
    p.rect(0, 0, 8, 8, 1, 3)
    p.rect(1, 1, 6, 6, 2, 2)
    p.rect(2, 2, 4, 4, 3, 1)
    data('cursor', next(p.tiles()))
    assert 256 < len(tiles) <= 512, len(tiles)
    data('patterns', b''.join(tiles))
    code.append(f'#define BANK1_COUNT {len(tiles)-256}')
    path.write_text('\n'.join(code)+'\n', encoding='ascii')
    print(f'{len(tiles)} unique CGB background tiles.')
