"""Run only under rom.mjs with its mock server and isolated loopback bridge."""
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from emulator import LocalCable, emulator, frame

cable = LocalCable()
history = []
online = False


def exchange(byte):
    reply = cable.exchange(byte) if online else 0xff
    history.append((byte, reply))
    return reply


game = emulator(exchange, headless=True)


def advance(frames=8):
    for _ in range(frames):
        assert frame(game)


def tap(key):
    game.button(key, delay=2)
    advance(4)


try:
    advance(115)
    assert history[-1] == (0x50, 0xff), history
    tap('b')
    game.button_press('a')
    advance()
    online = True
    advance(35)
    assert (0x50, 0x4c) in history and (0x4b, 0x21) in history, history
    assert history[-1] == (0, 0xa1), history
    assert all(b < 0x80 for b, _ in history), 'Preview leaked into live control'
    game.button_release('a')
    advance()
    tap('left')
    tap('left')
    for _ in range(10):
        tap('up')
    tap('select')
    game.button_press('a')
    advance(10)
    assert history[-1] == (0x80 + 20 + 9, 0xa2), history
    time.sleep(.09)
    # Switch from momentary playback to the toggle without a stop in between.
    before = len(history)
    tap('b')
    game.button_release('a')
    advance(12)
    assert all(b == 0x80 + 20 + 9 for b, _ in history[before:]), history
    tap('b')
    advance()
    assert history[-1] == (0, 0xa1), 'Second B press must stop playback'
    time.sleep(.09)
    tap('down')
    game.button_press('a')
    advance()
    assert history[-1] == (0x80 + 20 + 8, 0xa2)
    time.sleep(.09)
    game.button_release('a')
    advance()
    assert history[-1] == (0, 0xa1)
    time.sleep(.09)

    # Holding B toggles just once. Start wins even with both buttons down.
    game.button_press('b')
    advance(18)
    assert history[-1] == (0x80 + 20 + 8, 0xa2)
    game.button_press('a')
    advance()
    time.sleep(.09)
    before = len(history)
    tap('start')
    advance(15)
    assert history[before:] and all(p == (0, 0xa1) for p in history[before:]), history
    game.button_release('a')
    game.button_release('b')
    advance()
    assert history[-1] == (0, 0xa1)
    time.sleep(.09)

    # Turning B off with A held keeps A active. Start also stops A alone.
    tap('b')
    game.button_press('a')
    advance()
    tap('b')
    advance()
    assert history[-1] == (0x80 + 20 + 8, 0xa2)
    time.sleep(.09)
    tap('start')
    advance()
    assert history[-1] == (0, 0xa1)
    game.button_release('a')
    advance()
    time.sleep(.09)

    # Start clears a latched B even when neither button is physically down.
    tap('b')
    advance()
    assert history[-1] == (0x80 + 20 + 8, 0xa2)
    time.sleep(.09)
    tap('start')
    advance()
    assert history[-1] == (0, 0xa1)
    assert sum(b == 0x4b for b, _ in history) == 1, 'Start must preserve the link'
    time.sleep(.09)

    tap('right')
    tap('right')
    tap('b')
    advance()
    assert history[-1] == (0x80 + 60 + 20 + 8, 0xa2)
    for _ in range(6):
        time.sleep(.055)
        advance()
    # Simulate a lost cable while playing, then wait for the bridge to stop.
    online = False
    advance(12)
    time.sleep(.62)
    online = True
    advance(35)
    assert history[-1] == (0, 0xa1), 'Reconnecting must clear a latched B'
    assert all(b < 0x80 for b, _ in history[-5:])
    print('ROM verified', len(history), 'serial exchanges')
finally:
    game.stop(save=False)
    cable.close()
