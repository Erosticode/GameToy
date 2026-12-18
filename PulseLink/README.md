# PulseLink

A 32 KiB Game Boy Color controller for a vibration-capable device in [Intiface Central](https://intiface.com/). The ROM has four patterns, ten levels, three speeds and a moving cursor. The cursor previews timing. It does not measure the device.

![PulseLink ready in simulation](preview.png) ![Wave toggled on with B](wave.png)

## Try it on a PC

Use Node.js 22 or newer and run commands from the directory containing `package.json`. Python and PyBoy are only needed for the emulator. On a fresh copy, run the following in PowerShell.

```powershell
npm ci
python -m pip install pyboy==2.7.0
npm run demo
```

The demo opens the included ROM and runs a loopback-only simulation. It never connects to Intiface. Wait for **SIM**, then hold **A**. Press **Esc** to quit. You can also load `PulseLink.gbc` into any CGB emulator for an offline preview.

| Game Boy | PyBoy keyboard | Action |
| --- | --- | --- |
| Hold A | Hold A | Play the selected pattern while held. |
| Tap B | S | Toggle continuous playback on or off. |
| Left / Right | Left / Right | Select Steady, Pulse, Wave or Double. |
| Up / Down | Up / Down | Set level 1–10 relative to the bridge limit. |
| Select | Backspace | Cycle 1×, 2× and 0.5×. Steady stays constant. |
| Start | Enter | Stop playback and clear both controls. The link stays connected. |

The two buttons light up independently. Playback continues while either button is lit. For example, hold A, tap B and release A to keep the pattern running. After Start, release any held buttons before pressing them again.

## Connect a Chromatic

1. Copy **PulseLink.gbc** to a compatible Game Boy flash cartridge as you would any CGB homebrew ROM. Only the ROM is needed on the cart. This is a CGB-only, ROM-only cartridge image with no mapper or save RAM.
2. On the Chromatic with Shiny Relay, join the same trusted LAN as the computer using **SYSTEM → WI-FI** (2.4 GHz on the handheld). Set **SYSTEM → LINK CABLE → NEARBY**. Leave other nearby link partners off. No Shiny Gen account, NETWORK room, gateway override or firmware change is needed.
3. On the computer run `npm ci` once if needed, then `npm start`. This starts a simulated peer. Allow inbound UDP 47820 on your private LAN if prompted. Launch the ROM. Look for **SIM** on the handheld and **PulseLink ready** in the terminal.
4. Hold A, change settings, then release A. Tap B to try continuous playback and press Start to stop. Check the pattern and stop messages in the terminal. Note the console IP printed after **CWL2 peer**. Press **Ctrl+C** to exit simulation.

If broadcast discovery fails, look up the Chromatic's IPv4 address in your router and run `node bridge/main.js --peer 192.168.1.42` with that address. Ensure the two clients can reach each other, guest isolation is off and no other application owns UDP 47820. A stock Game Boy Color has no Shiny Relay Wi-Fi and will stay **OFFLINE** without a compatible link peer.

## Run with Intiface Central

1. Start the engine in [Intiface Central](https://intiface.com/docs/intiface-central/quickstart/) on the **same computer**. In Devices, scan, connect the intended device and stop scanning. A supported rumble gamepad is one option for a first test. Close other client apps.
2. Run `node bridge/main.js --list` and note the index of the device with vibration outputs. Verify its name each time you connect.
3. Replace the sample IP and index below with the Chromatic address and that device's index. Wait for **LIVE** before pressing A or B.

```powershell
node bridge/main.js --live --peer 192.168.1.42 --device 0 --limit 30
```

4. Test with the device on a table, starting at a low level. Hold A briefly, release and confirm it stops. Tap B twice to check the toggle. Tap B again and press Start to verify that playback stops. Use **Ctrl+C** to stop and exit the bridge. If output ever persists, use Central's engine stop or the device's physical power switch.

For an emulator with a real device, use `--peer 127.0.0.1` in the live command and launch `python emulator.py` in another terminal. Keep `PulseLink.sym` next to the matching ROM. Avoid save states, fast-forward and rewind during live control.

### If the device disconnects

Leave the bridge running. PulseLink shows **OFFLINE** and clears playback. Reconnect the device in Intiface Central, scanning again if needed. If a motor command timed out and Central still lists the device, disconnect it there first.

When the same device index, name and display name return, the bridge reapplies `--limit` and the ROM reconnects automatically. Wait for **LIVE**, then press A or B again. Commands sent while offline are discarded.

The device must be connected at startup. If its index or name changes, press **Ctrl+C**, check `--list` and restart the bridge with the verified index. Losing the connection to Central itself still ends the bridge.

### Output and limits

- Only **LIVE** can drive hardware. The bridge uses the [Buttplug JS client](https://github.com/buttplugio/buttplug-js) 5.0.2 with the v4 protocol at `ws://127.0.0.1:12345`. For another local port, add `--port N` to both list and live commands.
- The selected device's vibration motors run together. Other actuator types are ignored. Stop targets the whole selected device. PulseLink never sends a global stop.
- `--limit` defaults to 30% of each motor's maximum step. Valid values are 1–100. The cap rounds down, then the ten levels map to available steps. Adjacent levels can match on coarse motors. A motor with no step under the limit stays at zero. Device latency and timing limits can soften fast pulses.
- During playback the ROM refreshes the command about every 100 ms. The bridge requests a stop after 500 ms without a fresh exchange. A link change clears both buttons and requires a fresh press to play again. This software timeout depends on the bridge running and a working connection to Central. It cannot guarantee a physical stop after a computer, Bluetooth or device failure.
- CWL2 uses unauthenticated LAN datagrams. The peer filter and application handshake reduce accidental input. They do not authenticate the sender. Keep UDP 47820 on a trusted network and never forward it from the internet.

## How it works

The ROM writes SB and SC at FF01 and FF02, using the normal internal serial clock. Shiny Relay carries the link byte in CWL2 over Wi-Fi. The Node bridge behaves as a slave, answers HELLO and HELLO_PROBE, acknowledges exchanges, caches duplicate replies, handles CANCEL and tracks session changes. It computes pattern timing locally to keep Wi-Fi traffic small. The separate network window and its HTTPS gateway are unused.

| ROM byte | Bridge reply | Purpose |
| --- | --- | --- |
| `50`, then `4B` | `4C`, then `21` | Identify PulseLink and reset output |
| `00` | `B1` simulation or `A1` live | Stop or idle. Required before playback |
| `80`–`F7` | `B2` simulation or `A2` live | Start or refresh a pattern |
| Device unavailable or invalid for the current state | `FF` | Disarm and retry |

Byte values are hexadecimal. A play byte is `0x80 + pattern * 30 + speed * 10 + level - 1`. Pattern indices follow the order in the controls table. Speed indices 0, 1, 2 correspond to 2, 1, 0.5 seconds per cycle. The reply acknowledges bridge acceptance. Motor commands run asynchronously.

## Build and test

The ROM is prebuilt. To rebuild, install [GBDK-2020 4.6.0](https://github.com/gbdk-2020/gbdk-2020/releases/tag/4.6.0) and set `GBDK_HOME` to its root, or extract it under `.tools/gbdk`. The build needs Python 3.10+ and uses only its standard library.

```powershell
npm run build
npm test
npm run test:rom
```

The build generates original 2-bit tiles, links the ROM and validates the cartridge header and both checksums. The last test needs PyBoy 2.7.0 and free loopback UDP port 47820. Stop any running bridge first. The test boots the same ROM, emulates the link in memory and observes the real client's WebSocket commands against a mock server. It never opens a physical device.

The implementation follows the CWL2 wire format described in the [Shiny Relay 1.0.2](https://shinyrelay.com/) protocol. The firmware tree is not a build dependency.
