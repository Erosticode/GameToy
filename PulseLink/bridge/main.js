import dgram from 'node:dgram';
import { spawn } from 'node:child_process';
import { isIPv4 } from 'node:net';
import { parseArgs } from 'node:util';
import { Cable, Controller, isHello } from './link.js';
import { connect, outputs, watchDevice } from './intiface.js';

const usage = `PulseLink • Game Boy Color to Intiface Central
  npm run demo                           Launch a simulation in PyBoy
  npm start                              Discover a Chromatic and simulate
  node bridge/main.js --peer 127.0.0.1   Simulate with the PyBoy adapter
  node bridge/main.js --list             List connected Intiface devices
  node bridge/main.js --live --peer IP --device INDEX [--limit 30]

Live control requires a trusted LAN, a specific console IPv4 and a device index.
--limit is a percentage of maximum vibration (1–100, default 30).
--port changes the local Intiface port (default 12345). Ctrl+C stops and exits.`;

let socket, timer, central, controller, emulator, closing = false;
async function finish(error) {
    if (closing) return;
    closing = true;
    if (error) console.error(error.message || error);
    clearInterval(timer);
    if (emulator && emulator.exitCode === null) emulator.kill();
    socket?.close();
    if (central?.client.connected) {
        await controller?.output?.stop();
    }
    await central?.close();
    process.exit(error ? 1 : 0);
}

function number(value, min, max, label) {
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max)
        throw new Error(`Expected ${label} from ${min} to ${max}`);
    return Number(value);
}

async function main() {
    const { values: opt } = parseArgs({ options: {
        help: { type: 'boolean', short: 'h' },
        demo: { type: 'boolean' },
        live: { type: 'boolean' }, list: { type: 'boolean' },
        device: { type: 'string' }, peer: { type: 'string' },
        limit: { type: 'string', default: '30' }, port: { type: 'string', default: '12345' }
    }});
    if (opt.help) return console.log(usage);
    if (opt.demo) {
        if (opt.live || opt.list || opt.peer || opt.device) throw new Error(usage);
        opt.peer = '127.0.0.1';
    }
    if ((opt.peer && !isIPv4(opt.peer)) || opt.peer === '0.0.0.0' || opt.peer === '255.255.255.255')
        throw new Error('Use a single console IPv4 address');
    if (opt.live && (!opt.peer || opt.device === undefined || opt.list)) throw new Error(usage);
    const limit = number(opt.limit, 1, 100, 'limit');
    const port = number(opt.port, 1, 65535, 'port');
    if (opt.live || opt.list) {
        central = await connect(`ws://127.0.0.1:${port}`, finish);
        const { client } = central;
        if (opt.list) {
            for (const [index, d] of client.devices) {
                console.log(`[${index}] ${d.displayName || d.name} — ${outputs(d).length} vibration outputs`);
            }
            if (!client.devices.size) console.log('No devices. Scan and connect in Intiface Central first.');
            return finish();
        }
        const index = number(opt.device, 0, 0xffffffff, 'device index');
        const device = client.devices.get(index);
        if (!device) throw new Error('Device unavailable. Connect it in Central and run --list.');
        const label = `[${index}] ${device.displayName || device.name}`;
        controller = new Controller(null, true, console.log);
        watchDevice(client, device, limit, (motor, reason) => {
            if (closing) return;
            controller.setOutput(motor);
            if (motor) console.log(`LIVE • ${label} • limit ${limit}% • peer ${opt.peer}`);
            else console.warn(`${reason} • waiting for ${label} to reconnect in Intiface Central`);
        }, finish);
    } else {
        controller = new Controller({ set() {}, stop() {} }, false, console.log);
        console.log('SIM • No device access.');
        if (opt.peer !== '127.0.0.1') console.log('Start PulseLink.gbc with LINK CABLE set to NEARBY.');
    }

    const cable = new Cable(controller);
    let peer, lastHello = -Infinity, lastRx = 0;
    socket = dgram.createSocket('udp4');
    socket.on('error', finish);
    const send = (packet, dest) => socket.send(packet, dest.port, dest.address);
    socket.on('message', (data, from) => {
        if (closing || (opt.peer && from.address !== opt.peer)) return;
        if (from.port !== 47820 && from.address !== '127.0.0.1') return;
        const now = performance.now();
        if (!peer) {
            if (!isHello(data)) return;
            peer = from;
            console.log(`CWL2 peer ${peer.address} • waiting for ROM`);
        }
        if (peer.address !== from.address || peer.port !== from.port) return;
        lastRx = now;
        const before = controller.stage;
        const response = cable.receive(data, now);
        if (response) send(response, peer);
        if (before !== 3 && controller.stage === 3) console.log('PulseLink ready');
    });
    socket.bind(47820, opt.peer === '127.0.0.1' ? '127.0.0.1' : '0.0.0.0', () => {
        console.log('Listening on UDP 47820 • Ctrl+C to stop');
        if (opt.demo) {
            console.log('Arrows adjust controls • Backspace changes speed • Hold A to pulse • S toggles playback • Esc exits');
            emulator = spawn('python', ['emulator.py'], {
                cwd: new URL('../', import.meta.url), stdio: 'inherit', windowsHide: true
            });
            emulator.on('error', finish);
            emulator.on('exit', code => finish(code ? new Error('PyBoy exited with code ' + code) : null));
        }
        timer = setInterval(() => {
            const now = performance.now();
            controller.tick(now);
            if (peer && now - lastRx > 3000) {
                controller.reset();
                peer = undefined;
                console.log('Peer offline');
            }
            if (now - lastHello >= 500) {
                lastHello = now;
                if (peer) send(cable.hello, peer);
                else if (opt.peer && opt.peer !== '127.0.0.1') {
                    send(cable.hello, { address: opt.peer, port: 47820 });
                }
            }
        }, 15);
    });
}

process.on('SIGINT', () => finish());
process.on('SIGTERM', () => finish());
main().catch(finish);
