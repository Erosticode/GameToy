"""Exercise the actual ROM in PyBoy without a player's save or a haptic device."""
from hashlib import sha256
from io import BytesIO
from itertools import groupby
import os
import time

from pyboy import PyBoy

from build import IPS, ROM, source
from play import LocalCable, emulator, frame


def check_ips():
    # Independently apply the literal IPS records to the verified original.
    original = source()
    patched = bytearray(original)
    data = IPS.read_bytes()
    assert data.startswith(b"PATCH")
    pos = 5
    while data[pos:pos+3] != b"EOF":
        offset = int.from_bytes(data[pos:pos+3], "big")
        size = int.from_bytes(data[pos+3:pos+5], "big")
        assert size and offset + size <= 0x4000
        pos += 5
        patched[offset:offset+size] = data[pos:pos+size]
        pos += size
    assert data[pos:] == b"EOF" and patched == ROM.read_bytes()
    assert len(patched) == len(original) and patched[0x147:0x14a] == bytes([0x1b, 6, 2])
    assert (sum(patched[0x134:0x14e]) + 25) & 255 == 0
    total = sum(patched[:0x14e]) + sum(patched[0x150:])
    assert total & 65535 == int.from_bytes(patched[0x14e:0x150], "big")
    print("IPS round trip, mapper, size and both checksums OK")


def simulate(byte):
    return {0x50: 0x4c, 0x4b: 0x21, 0: 0xb1}.get(byte, 0xb2)


def check_replay():
    # A slow VBlank handler can cause dropped frames and alter ball physics.
    # Use the same input timings and compare the entire rendered sequence.
    def replay(game):
        screens = []
        game.set_emulation_speed(0)
        try:
            for i in range(2600):
                if i >= 220 and (i - 220) % 65 == 0:
                    game.button("a", delay=3)
                if i >= 880 and (i - 880) % 54 == 0:
                    game.button("left", delay=9)
                assert frame(game)
                screens.append(sha256(game.screen.ndarray.tobytes()).digest())
        finally:
            game.stop(save=False)
        return screens

    original = replay(PyBoy(BytesIO(source()), window="null", sound_emulated=False))
    patched = replay(emulator(simulate, headless=True))
    for i, (before, after) in enumerate(zip(original, patched), 1):
        assert before == after, f"Replay diverged on frame {i}"
    print("All 2600 replay frames match the original")


def advance(game, count, key=None):
    if key:
        game.button(key, delay=3)
    for _ in range(count):
        assert frame(game)


def check_buttons(cable, options):
    # Normal button input only. Start with a blank battery save each time.
    history = []
    edges = []

    def exchange(byte):
        if history and (byte >= 128) != (history[-1] >= 128):
            edges.append(game.frame_count)
            if cable:
                # Leave time for the mock motor's rate limit under turbo emulation.
                time.sleep(.075)
        history.append(byte)
        return cable.exchange(byte) if cable else simulate(byte)

    game = emulator(exchange, headless=True)
    try:
        advance(game, 220)
        if options:
            advance(game, 195, "a")  # English
            advance(game, 110, "a")
            advance(game, 20, "down")
            advance(game, 20, "down")
            advance(game, 130, "a")  # Option
            advance(game, 18, "a")   # Rumble
            advance(game, 120, "right")  # Mild
            assert game.memory[0xd928] == 1
            start = len(history)
            advance(game, 120, "right")  # Off
            assert game.memory[0xd928] == 2 and not any(history[start:])
            advance(game, 145, "right")  # Strong
            assert game.memory[0xd928] == 0
            expected = [0x82, 0, 0x84, 0]
        else:
            for _ in range(13):
                advance(game, 65, "a")  # Start, Red Field, launch
            assert game.memory[0xd902] == 5
            expected = [0x89, 0, 0x89, 0]
        changes = [byte for byte, _ in groupby(history)]
        assert changes == [0x50, 0x4b, 0, *expected], changes
        if not options:
            widths = [end - start for start, end in zip(edges[::2], edges[1::2])]
            assert widths == [9, 9], widths
            print("Both Red Field hits lasted nine frames (about 150 ms)")
        print("Options" if options else "Red Field", bytes(changes).hex(" "))
    finally:
        game.stop(save=False)


def check_link():
    history = []
    online = False
    mask = 0

    def exchange(byte):
        history.append(byte)
        return simulate(byte) if online else 0xff

    game = emulator(exchange, headless=True)
    mem = game.memory

    def inject(_):
        mem[0xd817] = mask

    # Synthetic patterns only in this test, just before the cable poll.
    game.hook_register(0, 0x3000, inject, None)
    try:
        advance(game, 160)
        assert set(history) == {0x50}
        mask = 0xff
        online = True
        advance(game, 30)
        assert history[-1] == 0 and max(history) < 128  # stale hit suppressed
        mask = 0
        advance(game, 8)
        for mask, command in [(1, 0x81), (0x11, 0x82), (0x33, 0x84), (0xff, 0x89)]:
            advance(game, 14)
            assert history[-2:] == [command, command]
        mem[0xd928] = 2
        advance(game, 6)
        assert history[-1] == 0
        mem[0xd928] = 0
        mask = 0
        advance(game, 8)

        # Hold SC busy across a short hit, release and new hit.
        mask = 0xff
        for _ in range(5):
            advance(game, 1)
            if mem[0xffcb] == 0x89 and mem[0xffcc]:
                break
        assert mem[0xffcb] == 0x89 and mem[0xffcc]
        start = len(history)
        mask = 0
        for i in range(14):
            if i == 11:  # Start again after the nine-frame minimum has elapsed.
                mask = 0xff
            mem[0xff02] = 0x80
            assert game.tick()
        assert len(history) == start
        mem[0xff02] = 0
        advance(game, 8)
        assert history[start:start+3] == [0x89, 0, 0x89]

        # A long stall expires the exchange. No late playback after reconnect.
        for _ in range(7):
            if mem[0xffcc]:
                break
            advance(game, 1)
        assert mem[0xffcc]
        start = len(history)
        for _ in range(35):
            mem[0xff02] = 0x80
            assert game.tick()
        assert len(history) == start and not mem[0xffce]
        mem[0xff02] = 0
        advance(game, 35)
        assert history[start:start+3] == [0x50, 0x4b, 0]
        assert max(history[start:]) < 128
        mem[0xd8f2] = 1
        start = len(history)
        advance(game, 30)
        assert len(history) == start
        print("Offline, reconnect, strength, delayed ACK, timeout and printer guard OK")
    finally:
        game.stop(save=False)


if __name__ == "__main__":
    check_ips()
    check_link()
    check_replay()
    # The Node test sets this only after its isolated loopback bridge is ready.
    cable = LocalCable() if os.environ.get("PINBALL_MOCK_BRIDGE") == "1" else None
    try:
        check_buttons(cable, options=False)
        check_buttons(cable, options=True)
    finally:
        if cable:
            cable.close()
