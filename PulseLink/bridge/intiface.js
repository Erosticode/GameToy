import {
    ButtplugClient, ButtplugDeviceError, ButtplugNodeWebsocketClientConnector, DeviceOutput, OutputType
} from 'buttplug';

class IntifaceTimeout extends Error {}

async function within(work, ms) {
    let timer;
    try {
        return await Promise.race([work, new Promise((_, reject) => {
            timer = setTimeout(() => reject(new IntifaceTimeout('Intiface did not reply in time')), ms);
        })]);
    } finally {
        clearTimeout(timer);
    }
}

// The pinned JS client negotiates MaxPingTime but does not schedule pings.
class Client extends ButtplugClient {
    ping() { return this.sendMsgExpectOk({ Ping: { Id: 1 } }); }
}

export async function connect(url, onFailure) {
    const client = new Client('PulseLink GBC');
    const socket = new ButtplugNodeWebsocketClientConnector(url);
    try {
        await within(client.connect(socket), 5000);
    } catch (error) {
        await socket.disconnect();
        throw error;
    }
    client.on('disconnect', () => onFailure(new Error('Intiface disconnected')));
    const ms = client.serverInfo.maxPingTime;
    const timer = ms > 0 ? setInterval(() => {
        within(client.ping(), ms).catch(onFailure);
    }, Math.max(1, Math.floor(ms / 2))) : null;
    return {
        client,
        async close() {
            clearInterval(timer);
            client.removeAllListeners('disconnect');
            // client.disconnect() in 5.0.2 sends a global StopCmd, including
            // unrelated devices. We already issue a device-specific stop.
            await socket.disconnect();
        }
    };
}

export function outputs(device) {
    return [...device.features.values()].filter(f => f.hasOutput(OutputType.Vibrate));
}

// Central creates a new device object on each connection. Keep the original
// selection, but validate the features and calculate the limit each time.
export function watchDevice(client, selected, limit, onChange, onFailure) {
    let active;
    function detach(reason) {
        active = null;
        onChange(null, reason);
    }
    function attach(device) {
        const motor = vibrator(device, limit, error => {
            // A pending command can fail after removal or even after reconnect.
            if (active !== device) return;
            // A device command may fail or time out before Central reports removal.
            if (!(error instanceof ButtplugDeviceError || error instanceof IntifaceTimeout)) {
                return onFailure(error);
            }
            detach(error.message);
            motor.stop();
        });
        active = device;
        onChange(motor);
    }

    attach(selected);
    client.on('deviceremoved', device => {
        if (device === active) detach('Device disconnected');
    });
    client.on('deviceadded', device => {
        if (active || device.index !== selected.index) return;
        if (device.name !== selected.name || device.displayName !== selected.displayName) {
            return detach('Device name changed');
        }
        try {
            attach(device);
        } catch (error) {
            detach(error.message);
        }
    });
}

// Never queue a pattern behind a slow device. A stop can always be written
// immediately, even when an earlier output is still awaiting acknowledgement.
export function vibrator(device, limit, onFailure) {
    const motors = outputs(device).map(feature => {
        const [min, max] = feature.output(OutputType.Vibrate).valueRange;
        if (min !== 0 || !Number.isSafeInteger(max) || max <= 0) {
            throw new Error('Unsupported vibration range. Expected zero-based steps.');
        }
        return { feature, steps: Math.floor(max * limit / 100) };
    });
    if (!motors.length) throw new Error('This device has no vibration output');
    if (motors.every(m => !m.steps)) {
        throw new Error('No vibration step fits under this limit');
    }

    let pending = 0, lastAt = -Infinity, failed = false;
    const gap = Math.max(45, device.messageTimingGap || 0);
    function watch(work) {
        pending++;
        return within(work, 1000).catch(error => {
            failed = true;
            onFailure(error);
        }).finally(() => pending--);
    }
    return {
        set(level, now, envelope = 1) {
            if (failed || pending || now - lastAt < gap) return;
            for (const motor of motors) {
                // Quantize the peak first so even coarse motors can play
                // the default Wave. Never round past the configured cap.
                const peak = motor.steps ? Math.max(1, Math.round(motor.steps * level)) : 0;
                const value = Math.round(peak * envelope);
                if (value === motor.last) continue;
                lastAt = now;
                motor.last = value;
                watch(motor.feature.runOutput(DeviceOutput.Vibrate.value(value)));
            }
        },
        stop() {
            for (const motor of motors) motor.last = undefined;
            return watch(device.stop());
        }
    };
}
