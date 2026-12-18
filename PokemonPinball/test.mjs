// End-to-end test. Use the actual PulseLink bridge with an ephemeral mock
// Buttplug v4 server, a fictitious device and a loopback-only UDP peer.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import test from 'node:test';

const require = createRequire(new URL('../PulseLink/package.json', import.meta.url));
const { WebSocketServer } = require('ws');

test('Pinball to PulseLink to mock Intiface', { timeout: 30000 }, async t => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    t.after(() => {
        for (const socket of server.clients) socket.terminate();
        server.close();
    });
    await once(server, 'listening');
    const actions = [];
    const pad = { DeviceIndex: 7, DeviceName: 'Mock pad', DeviceFeatures: {
        0: { FeatureIndex: 0, FeatureDescriptor: 'Motor', Output: { Vibrate: { Value: [0, 100] } } }
    }};
    server.on('connection', socket => socket.on('message', raw => {
        for (const request of JSON.parse(raw.toString())) {
            const [name, msg] = Object.entries(request)[0];
            const { Id } = msg;
            const reply = name === 'RequestServerInfo' ? { ServerInfo: {
                Id, ServerName: 'Mock', ProtocolVersionMajor: 4, ProtocolVersionMinor: 0, MaxPingTime: 500
            }} : name === 'RequestDeviceList' ? { DeviceList: { Id, Devices: { 7: pad } } } : { Ok: { Id } };
            if (name === 'OutputCmd' || name === 'StopCmd') {
                assert.equal(msg.DeviceIndex, 7);
                actions.push(name === 'StopCmd' ? 'stop' : msg.Command.Vibrate.Value);
            }
            socket.send(JSON.stringify([reply]));
        }
    }));

    const cwd = new URL('./', import.meta.url);
    const bridge = spawn(process.execPath, ['../PulseLink/bridge/main.js',
        '--live', '--peer', '127.0.0.1', '--port', String(server.address().port),
        '--device', '7', '--limit', '30'], { cwd, windowsHide: true });
    t.after(() => bridge.kill());
    let log = '';
    await new Promise((resolve, reject) => {
        bridge.stdout.on('data', data => {
            log += data;
            if (log.includes('Listening on UDP')) resolve();
        });
        bridge.stderr.on('data', data => log += data);
        bridge.once('exit', () => reject(new Error(log)));
    });
    const runner = spawn('python', ['test_patch.py'], { cwd, windowsHide: true,
        env: { ...process.env, PINBALL_MOCK_BRIDGE: '1' } });
    t.after(() => runner.kill());
    let result = '';
    for (const stream of [runner.stdout, runner.stderr]) stream.on('data', data => result += data);
    const [exit] = await once(runner, 'exit');
    t.diagnostic(result);
    t.diagnostic(log);
    assert.equal(exit, 0);
    assert.deepEqual(actions, [30, 'stop', 30, 'stop', 9, 'stop', 15, 'stop']);
});
