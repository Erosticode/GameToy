import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import { WebSocketServer } from 'ws';

function child(command, args) {
    const proc = spawn(command, args, { windowsHide: true });
    proc.log = '';
    for (const stream of [proc.stdout, proc.stderr]) {
        stream.on('data', chunk => proc.log += chunk.toString());
    }
    return proc;
}

test('CGB ROM to CWL2 to Buttplug v4 over UDP and WebSocket', { timeout: 15000 }, async t => {
    const server = new WebSocketServer({ host: '127.0.0.1', port: 0 });
    t.after(() => {
        for (const client of server.clients) client.terminate();
        server.close();
    });
    await once(server, 'listening');
    const requests = [];
    const devices = { 7: { DeviceIndex: 7, DeviceName: 'Test pad', DeviceFeatures: {
        0: { FeatureIndex: 0, FeatureDescriptor: 'Large', Output: { Vibrate: { Value: [0, 100] } } },
        1: { FeatureIndex: 1, FeatureDescriptor: 'Small', Output: { Vibrate: { Value: [0, 20] } } },
        2: { FeatureIndex: 2, FeatureDescriptor: 'Other', Output: { Rotate: { Value: [0, 30] } } }
    }}, 9: { DeviceIndex: 9, DeviceName: 'Other', DeviceFeatures: {} } };
    server.on('connection', socket => {
        socket.on('message', raw => {
            for (const msg of JSON.parse(raw.toString())) {
                requests.push(msg);
                const [name, { Id }] = Object.entries(msg)[0];
                const reply = name === 'RequestServerInfo' ? { ServerInfo: {
                    Id, ServerName: 'Mock Central', ProtocolVersionMajor: 4, ProtocolVersionMinor: 0, MaxPingTime: 500
                }} : name === 'RequestDeviceList' ? { DeviceList: { Id, Devices: devices }} : { Ok: { Id }};
                socket.send(JSON.stringify([reply]));
            }
        });
    });

    const args = ['bridge/main.js', '--port', String(server.address().port)];
    const list = child(process.execPath, [...args, '--list']);
    assert.equal((await once(list, 'exit'))[0], 0, list.log);
    assert.match(list.log, /\[7\] Test pad .* 2 vibration outputs/);
    assert.ok(!requests.some(r => r.StopCmd || r.OutputCmd));

    const bridge = child(process.execPath, [...args, '--live', '--peer', '127.0.0.1', '--device', '7']);
    t.after(() => bridge.kill());
    await new Promise((resolve, reject) => {
        bridge.stdout.on('data', () => { if (bridge.log.includes('Listening on UDP')) resolve(); });
        bridge.once('exit', () => reject(new Error(bridge.log)));
    });
    const runner = child('python', ['test/exercise.py']);
    t.after(() => runner.kill());
    const [exit] = await once(runner, 'exit');
    t.diagnostic(bridge.log);
    t.diagnostic(runner.log);
    assert.equal(exit, 0);
    assert.equal(requests[0].RequestServerInfo.ProtocolVersionMajor, 4);
    assert.ok(requests.some(r => r.Ping));
    const actions = requests.filter(r => r.OutputCmd || r.StopCmd);
    const stops = actions.filter(r => r.StopCmd);
    // B off, A release, Start with both, A alone, B alone, then link loss.
    assert.equal(stops.length, 6, JSON.stringify(actions));
    assert.ok(stops.every(m => m.StopCmd.DeviceIndex === 7));
    assert.ok(actions.at(-1).StopCmd, 'no late output after timeout');
    const motors = [[], []];
    for (const { OutputCmd: cmd } of actions) {
        if (!cmd) continue;
        assert.equal(cmd.DeviceIndex, 7);
        assert.deepEqual(Object.keys(cmd.Command), ['Vibrate']);
        motors[cmd.FeatureIndex].push(cmd.Command.Vibrate.Value);
    }
    assert.equal(Math.max(...motors[0]), 30);
    assert.equal(Math.max(...motors[1]), 6);
    assert.ok(motors[0].includes(27));
    assert.ok(motors[0].length > 4);
});
