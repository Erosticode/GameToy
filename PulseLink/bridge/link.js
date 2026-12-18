import { randomInt } from 'node:crypto';

// Shiny Relay's six-byte CWL2 packets. The ROM is always the clock master.
const REQ = 1, ACK = 2, CANCEL = 3, CANCELLED = 4, HELLO = 5, PROBE = 6;
export const packet = (kind, seq, value) => Buffer.from([0x43, 0x57, 2, kind, seq, value]);
export const isHello = b => b.length === 6 && b.readUIntBE(0, 3) === 0x435702 &&
    (b[3] === HELLO || b[3] === PROBE);

export class Cable {
    constructor(controller) {
        this.controller = controller;
        // Don't advertise the optional send-ahead extension.
        let id;
        do { id = randomInt(1, 65536); }
        while ((id & 255) === (((id >> 8) * 7 + 0x5a) & 255));
        this.hello = packet(HELLO, id >> 8, id & 255);
    }

    receive(b, now) {
        if (b.length !== 6 || b.readUIntBE(0, 3) !== 0x435702) return;
        const [, , , kind, seq, data] = b;
        if (isHello(b)) {
            const session = b.readUInt16BE(4);
            const changed = this.session !== session;
            if (changed) {
                this.controller.reset();
                this.session = session;
                this.last = undefined;
            }
            if (changed || kind === PROBE) return this.hello;
            return;
        }
        if (this.session === undefined || (kind !== REQ && kind !== CANCEL)) return;
        if (this.last) {
            const delta = (seq - this.last[4]) & 255;
            if (!delta) return this.last; // retry, including CANCEL after a lost ACK
            if (delta >= 128) return;     // old datagram
        }
        if (kind === CANCEL) {
            this.controller.reset();
            this.last = packet(CANCELLED, seq, 0);
        } else {
            this.last = packet(ACK, seq, this.controller.exchange(data, now));
        }
        return this.last;
    }
}

export const modes = ['Steady', 'Pulse', 'Wave', 'Double'];
export const periods = [2000, 1000, 500];
export const timeout = 500;

export function amplitude(mode, phase) {
    switch (mode) {
        case 0: return 1;
        case 1: return phase < 0.5 ? 1 : 0;
        case 2: return (1 - Math.cos(phase * 2 * Math.PI)) / 2;
        case 3: return phase < 0.15 || (phase >= 0.3 && phase < 0.45) ? 1 : 0;
    }
}

// One serial byte per exchange. A handshake and idle byte are required after
// startup, a peer change, malformed input or a missed heartbeat.
export class Controller {
    constructor(output, live = false, log = () => {}) {
        this.log = log;
        this.status = live ? 0xa1 : 0xb1;
        this.setOutput(output);
    }

    // A removed device can no longer receive a stop. Drop its command and
    // require a new handshake and idle before driving the next connection.
    setOutput(output) {
        this.output = output;
        this.command = 0;
        this.stage = 0;
    }

    reset() {
        this.stop();
        this.stage = 0;
    }

    stop() {
        if (this.command) {
            this.command = 0;
            this.output.stop();
            this.log('Stopped');
        }
    }

    exchange(byte, now) {
        if (!this.output) return 0xff;
        this.tickTimeout(now);
        this.lastSeen = now;
        if (byte === 0x50) {
            this.reset();
            this.stage = 1;
            return 0x4c;
        }
        if (byte === 0x4b && this.stage === 1) {
            this.stage = 2;
            return 0x21;
        }
        if (byte === 0 && this.stage >= 2) {
            this.stop();
            this.stage = 3;
            return this.status;
        }
        if (this.stage !== 3 || byte < 0x80 || byte > 0xf7) {
            this.reset();
            return 0xff;
        }
        if (byte !== this.command) {
            const index = byte - 0x80;
            const mode = Math.floor(index / 30);
            const period = periods[Math.floor(index / 10) % 3];
            if (!this.command || this.mode !== mode || this.period !== period) this.start = now;
            this.command = byte;
            this.mode = mode;
            this.period = period;
            this.level = (index % 10 + 1) / 10;
            this.log(`${modes[mode]}  ${1000 / period}x  level ${index % 10 + 1}/10`);
            this.tick(now);
        }
        return this.status + 1;
    }

    tickTimeout(now) {
        if (this.stage && now - this.lastSeen >= timeout) this.reset();
    }

    tick(now) {
        this.tickTimeout(now);
        if (!this.command) return;
        const phase = ((now - this.start) % this.period) / this.period;
        this.output.set(this.level, now, amplitude(this.mode, phase));
    }
}
