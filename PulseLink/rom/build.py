"""Build the standalone 32 KiB ROM and PyBoy symbol file with GBDK-2020."""
import os
import re
from pathlib import Path
import shutil
import subprocess
from tiles import generate

ROOT = Path(__file__).resolve().parents[1]
BUILD = ROOT / ".build"
GBDK = Path(os.environ.get("GBDK_HOME", ROOT / ".tools" / "gbdk"))
lcc = GBDK / "bin" / ("lcc.exe" if os.name == "nt" else "lcc")
if not lcc.is_file():
    raise SystemExit("Set GBDK_HOME to your GBDK-2020 directory (tested with 4.6.0).")
BUILD.mkdir(exist_ok=True)
generate(BUILD / "tiles.h")
subprocess.run([str(lcc.resolve()), "-I.", "-Wl-m", "-Wl-j", "-Wm-yC", "-Wm-ynPULSELINK",
                "-o", "PulseLink.gbc", "../rom/main.c"], cwd=BUILD, check=True)
rom = (BUILD / "PulseLink.gbc").read_bytes()
assert len(rom) == 32768 and rom[0x143] == 0xc0 and rom[0x147:0x14a] == bytes(3)
assert (sum(rom[0x134:0x14e]) + 25) & 255 == 0
assert (sum(rom[:0x14e] + rom[0x150:]) & 65535) == int.from_bytes(rom[0x14e:0x150], 'big')
symbols = (BUILD / 'PulseLink.noi').read_text(encoding="ascii")
with (ROOT / 'PulseLink.sym').open('w', encoding='ascii') as sym:
    for label in ('_receive_reply', '_sent_byte'):
        match = re.search(rf'^DEF {label} 0x([0-9A-Fa-f]+)$', symbols, re.M)
        if not match:
            raise SystemExit(f'Missing symbol {label}')
        print(f'00:{int(match[1], 16):04X} {label}', file=sym)
shutil.copyfile(BUILD / "PulseLink.gbc", ROOT / "PulseLink.gbc")
print("PulseLink.gbc - 32 KiB - CGB - header and global checksums OK")
