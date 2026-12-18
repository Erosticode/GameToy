"""Optional PyBoy cable for the same ROM used on hardware. Loopback only."""
from pathlib import Path
import secrets
import socket
import time

from pyboy import PyBoy

ROOT = Path(__file__).resolve().parent


class LocalCable:
    def __init__(self):
        self.socket = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self.socket.connect(('127.0.0.1', 47820))
        self.hello = b'CW\x02\x05' + (secrets.randbelow(65535) + 1).to_bytes(2, 'big')
        self.seq = 0

    def exchange(self, byte):
        self.seq = (self.seq + 1) & 255
        try:
            self.socket.send(self.hello)
            self.socket.send(b'CW\x02\x01' + bytes([self.seq, byte]))
            end = time.monotonic() + 0.035
            while (remaining := end - time.monotonic()) > 0:
                self.socket.settimeout(remaining)
                packet = self.socket.recv(64)
                if len(packet) == 6 and packet[:5] == b'CW\x02\x02' + bytes([self.seq]):
                    return packet[5]
        except (TimeoutError, ConnectionError):
            pass
        return 0xff

    def close(self):
        self.socket.close()


def emulator(exchange, *, headless=False):
    game = PyBoy(str(ROOT / 'PulseLink.gbc'), symbols=str(ROOT / 'PulseLink.sym'),
                 window='null' if headless else 'SDL2', scale=4, sound_emulated=False)
    if headless:
        game.set_emulation_speed(0)
    tx = game.symbol_lookup('_sent_byte')[1]
    rx = game.symbol_lookup('_receive_reply')[1]
    # PyBoy 2.7.0 always returns FF from SB. Intercept just after LDH A,($01)
    # so the regular code validates the response. Nothing patches the ROM file.
    if game.memory[rx:rx+2] != [0xf0, 1]:
        raise RuntimeError('Serial read not found. Use the matching ROM and symbols.')
    def reply(_):
        game.register_file.A = exchange(game.memory[tx])
    game.hook_register(0, rx+2, reply, None)
    return game


def frame(game):
    ok = game.tick()
    # PyBoy 2.7.0 leaves SC at 80 after its internal clock transfer.
    if game.memory[0xff02] == 0x80:
        game.memory[0xff02] = 0
    return ok


if __name__ == '__main__':
    cable = LocalCable()
    game = emulator(cable.exchange)
    try:
        while frame(game):
            pass
    finally:
        game.stop(save=False)
        cable.close()
