import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { ButtplugDeviceError } from 'buttplug';
import { vibrator, watchDevice } from '../bridge/intiface.js';
import { Controller } from '../bridge/link.js';

function fake(max, runOutput = () => Promise.resolve()) {
    const f = { hasOutput: () => true, output: () => ({ valueRange: [0, max] }), runOutput };
    return { index: 7, name: 'Pad', features: new Map([[0, f]]), stop: async () => {} };
}

test('refuse incompatible or overly coarse device ranges', () => {
    assert.throws(() => vibrator(fake(1), 30, assert.fail), /limit/);
    assert.throws(() => vibrator(fake(NaN), 30, assert.fail), /range/);
    assert.throws(() => vibrator({ features: new Map() }, 30, assert.fail), /no vibration/);
});

test('stop goes out during a pending output with no queued resurrection', async () => {
    const history = [];
    const delayed = Promise.withResolvers();
    const device = fake(10, cmd => {
        history.push(cmd.value);
        return delayed.promise;
    });
    device.stop = async () => history.push('stop');
    const motor = vibrator(device, 35, assert.fail);
    motor.set(1, 0);
    motor.set(.8, 100);
    await motor.stop();
    delayed.resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(history, [3, 'stop']);
    motor.set(.5, 200);
    assert.deepEqual(history, [3, 'stop', 2]);
});

test('low levels on coarse motors still pulse within the cap', async () => {
    const history = [];
    const motor = vibrator(fake(5, async cmd => history.push(cmd.value)), 30, assert.fail);
    for (const [i, envelope] of [0, .6, 1, .2].entries()) {
        motor.set(.1, i * 75, envelope);
        await new Promise(resolve => setImmediate(resolve));
    }
    assert.deepEqual(history, [0, 1, 0]);
});

test('disconnect disarms playback until the selected device returns and the ROM resyncs', async () => {
    const client = new EventEmitter();
    const control = new Controller(null, true);
    const pending = Promise.withResolvers();
    const history = [];
    const first = fake(100, cmd => {
        history.push(cmd.value);
        return pending.promise;
    });
    first.stop = async () => history.push('stale stop');
    const next = fake(20, async cmd => history.push(cmd.value));
    const exchange = (...bytes) => bytes.map(byte => control.exchange(byte, 0));
    watchDevice(client, first, 30, motor => control.setOutput(motor), assert.fail);
    client.emit('deviceremoved', { index: 9 });
    assert.deepEqual(exchange(0x50, 0x4b, 0, 0x89), [0x4c, 0x21, 0xa1, 0xa2]);

    client.emit('deviceremoved', first);
    control.tick(100);
    assert.deepEqual(exchange(0x89, 0x50, 0x4b, 0), [0xff, 0xff, 0xff, 0xff]);
    client.emit('deviceadded', { ...next, index: 9 });
    assert.equal(control.output, null);
    client.emit('deviceadded', { ...next, name: 'Other' });
    assert.equal(control.output, null);
    client.emit('deviceadded', { ...next, features: new Map() });
    assert.equal(control.output, null);

    client.emit('deviceadded', next);
    pending.reject(new Error('Late reply from removed device'));
    await new Promise(resolve => setImmediate(resolve));
    control.tick(200);
    assert.deepEqual(exchange(0x89, 0), [0xff, 0xff]);
    assert.deepEqual(history, [30]);
    assert.deepEqual(exchange(0x50, 0x4b, 0, 0x89), [0x4c, 0x21, 0xa1, 0xa2]);
    assert.deepEqual(history, [30, 6]);
    client.emit('deviceremoved', next);
    assert.equal(control.output, null);
});

test('a device error before the removal event waits for reconnect and attempts one stop', async () => {
    const client = new EventEmitter();
    const error = new ButtplugDeviceError('Gone');
    const device = fake(100, async () => { throw error; });
    let stops = 0, output;
    device.stop = async () => { stops++; throw error; };
    watchDevice(client, device, 30, motor => output = motor, assert.fail);
    output.set(1, 0);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(output, null);
    assert.equal(stops, 1);
    client.emit('deviceremoved', device);
    client.emit('deviceadded', fake(100));
    assert.ok(output);
});

test('a command timeout before removal also waits for reconnect', { timeout: 3000 }, async () => {
    const client = new EventEmitter();
    const device = fake(100, () => new Promise(() => {}));
    const offline = Promise.withResolvers();
    let output;
    watchDevice(client, device, 30, (motor, reason) => {
        output = motor;
        if (!motor) offline.resolve(reason);
    }, offline.reject);
    output.set(1, 0);
    assert.match(await offline.promise, /did not reply/);
    client.emit('deviceremoved', device);
    client.emit('deviceadded', fake(100));
    assert.ok(output);
});
