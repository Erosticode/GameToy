import test from 'node:test';
import assert from 'node:assert/strict';
import { Cable, Controller, packet, amplitude } from '../bridge/link.js';

function setup() {
    const values = [];
    const control = new Controller({
        set: (level, now, envelope) => values.push(level * envelope),
        stop: () => values.push('stop')
    }, true);
    const cable = new Cable(control);
    let seq = 250;
    function send(data, time = 0) {
        const response = cable.receive(packet(1, ++seq & 255, data), time);
        assert.equal(response[3], 2);
        return response[5];
    }
    function join(time = 0) {
        assert.equal(send(0x50, time), 0x4c);
        assert.equal(send(0x4b, time), 0x21);
        assert.equal(send(0, time), 0xa1);
    }
    return { cable, control, values, join, send };
}

test('discovery and explicit two-byte signature plus idle are mandatory', () => {
    const { cable, values, send, join } = setup();
    assert.equal(cable.receive(packet(1, 200, 0x89), 0), undefined);
    assert.deepEqual(cable.receive(packet(6, 0x11, 0x22), 0), cable.hello);
    assert.equal(send(0x89), 0xff);
    send(0x50);
    send(0x4b);
    assert.equal(send(0x89), 0xff);
    assert.deepEqual(values, []);
    join();
    assert.equal(send(0x89), 0xa2);
    assert.equal(send(0), 0xa1);
    assert.deepEqual(values, [1, 'stop']);
});

test('retry and cancel return the cached result without refreshing the watchdog', () => {
    const { cable, values, send, join, control } = setup();
    cable.receive(packet(5, 0, 2), 0);
    join();
    send(0x89);
    const ack = packet(2, 254, 0xa2);
    assert.deepEqual(cable.receive(packet(1, 254, 0x89), 350), ack);
    assert.deepEqual(cable.receive(packet(3, 254, 0), 375), ack);
    assert.equal(cable.receive(packet(1, 253, 0x87), 400), undefined);
    cable.receive(packet(5, 0, 2), 485);
    control.tick(500);
    assert.deepEqual(values, [1, 'stop']);
    assert.equal(send(0x89, 520), 0xff);
    assert.equal(send(0, 521), 0xff);
    join(530);
    send(0x80, 540);
    assert.deepEqual(values, [1, 'stop', .1]);
});

test('cancel before request, invalid commands and changed sessions disarm', () => {
    const { cable, values, send, join } = setup();
    cable.receive(packet(5, 0, 1), 0);
    join();
    send(0x89);
    assert.equal(send(0xf8), 0xff);
    join();
    send(0x80);
    cable.receive(packet(5, 1, 2), 1);
    assert.equal(send(0x80), 0xff);
    join(2);
    send(0x80, 2);
    assert.deepEqual(values, [1, 'stop', .1, 'stop', .1]);
    const cancel = packet(4, 10, 0);
    assert.deepEqual(cable.receive(packet(3, 10, 0), 3), cancel);
    assert.deepEqual(cable.receive(packet(1, 10, 0x89), 4), cancel);
    assert.equal(values.at(-1), 'stop');
});

test('all 120 combinations decode, including across sequence wrap', () => {
    const { cable, control, send, join } = setup();
    cable.receive(packet(5, 0, 3), 0);
    join();
    for (let m = 0; m < 4; m++) {
        for (let s = 0; s < 3; s++) {
            for (let l = 0; l < 10; l++) {
                assert.equal(send(0x80 + m*30 + s*10 + l), 0xa2);
                assert.equal(control.level, (l + 1) / 10);
                assert.equal(control.mode, m);
                assert.equal(control.period, [2000, 1000, 500][s]);
            }
        }
    }
});

test('pattern time is independent of retransmission and input refresh', () => {
    assert.equal(amplitude(0, .8), 1);
    assert.equal(amplitude(1, .51), 0);
    assert.equal(amplitude(2, .5), 1);
    assert.deepEqual([.1, .2, .3, .5].map(t => amplitude(3, t)), [1, 0, 1, 0]);
    const { cable, control, send, join, values } = setup();
    cable.receive(packet(5, 1, 1), 0);
    join();
    send(0x80 + 60 + 10 + 9);
    send(0x80 + 60 + 10 + 9, 300);
    control.tick(500);
    assert.deepEqual(values, [0, 1]);
});
