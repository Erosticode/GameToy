# Pokémon Pinball for PulseLink

**PokemonPinball-PulseLink.ips** is the standalone patch for a clean copy of Pokémon Pinball (Europe, En/Fr/De/Es/It, Rumble Version, revision 0). An [IPS patcher](https://www.marcrobledo.com/RomPatcher.js/) will usually accept any input, so check the original first. Only the following 2 MiB release is supported.

| File | SHA-256 |
| --- | --- |
| Original | `6c98bfb838beb284be3665b3bc60db33fdce8fbd60544f6ee203ef0ba06d571e` |
| Patched | `1221b64c49c9288d75600dca509c4478a387661f86f9ee60dd180d94fcc5bab7` |

## Try it on a Chromatic

1. Supply your own copy of Pokémon Pinball (Europe, Rumble Version, revision 0). Check its SHA-256 against the [supported release](PokemonPinball/README.md).
2. Apply the IPS patch to a copy of the game with an [IPS patcher](https://www.marcrobledo.com/RomPatcher.js/). For the PyBoy adapter, save the result as `PokemonPinball/PokemonPinball-PulseLink.gbc` under the project root.
3. Copy the patched **.gbc** to a compatible MBC5 flash cartridge with save support. Boot Pokémon Pinball directly. The patch speaks the [PulseLink protocol](../PulseLink/README.md#how-it-works) itself.
4. Connect a Shiny Relay Chromatic to the same trusted Wi-Fi network as your PC. Set **SYSTEM → LINK CABLE → NEARBY**. Keep other link partners off.
5. In PowerShell, from the workspace root, run `cd PulseLink`. Use Node.js 22+ and run `npm ci` once if dependencies are missing. Run `npm start` for simulation. Allow UDP 47820 on your private network. Note the **CWL2 peer** IP and wait for **PulseLink ready** in the terminal. The game has no extra connection screen.
6. In the English game, open **Option → Rumble**, press **A**, tap **Right** to change Strong to Mild and wait a second. The preview should log **level 3/10** followed by **Stopped**. Right again selects Off. The next Right selects Strong, whose preview uses level 5/10. Gameplay hits can reach 10/10. Press **Ctrl+C** in the terminal to exit simulation.

## Use a physical device

Start the Intiface Central engine on the PC, connect the intended vibration device and stop scanning. From the `PulseLink` directory, list devices and check the index. **Replace the example IP and index below with the ones you verified.**

```powershell
node bridge/main.js --list
node bridge/main.js --live --peer 192.168.1.42 --device 0 --limit 30
```

Wait for **LIVE** and **PulseLink ready**, then try the Mild preview with the device on a table. The limit caps the output as a percentage of maximum. **Off** silences game effects. **Ctrl+C** stops the bridge. The bridge requests a stop after 500 ms without a fresh exchange. If a motor keeps running, stop the engine in Central or use the device power switch. See [PulseLink's limits and connection notes](../PulseLink/README.md#output-and-limits).

If the device disconnects, keep playing and [reconnect it in Intiface Central](../PulseLink/README.md#if-the-device-disconnects). The bridge waits for it and the game resumes rumble on new effects. Missed hits are discarded.

## Play on a PC

Use two PowerShell windows at the workspace root. In the first, run the simulated bridge.

```powershell
node PulseLink/bridge/main.js --peer 127.0.0.1
```

In the second, run the game. Install PyBoy 2.7.0 once with `python -m pip install pyboy==2.7.0` if needed.

```powershell
python PokemonPinball/play.py
```

For physical output, replace the simulated bridge command with the live command above from the `PulseLink` directory, using `--peer 127.0.0.1`. Restart the bridge between sessions. PyBoy uses **A**, **S**, the arrow keys, **Enter** and **Backspace** for A, B, D-pad, Start and Select. Avoid fast-forward, rewind and save states with live output.

## Implementation and tests

The patch redirects all three motor operations to an unused byte of high RAM. This preserves the timing of the display interrupts. The header now selects MBC5 with RAM and battery, retaining the 8 KiB save size. The original motor used [bit 3 of the MBC5 RAM bank register](https://mgba-emu.github.io/gbdoc/).

The game rotates a mask in `$D817` once per enabled frame. The patch maps the number of set bits to a steady PulseLink level and halves it, rounding up, on Mild. A new level lasts at least nine frames (about 150 ms) unless changed, disabled or interrupted. Longer effects keep their original duration. Output is refreshed every six frames. Actual feel depends on Wi-Fi, device latency and motor resolution.

The serial routine runs during the game's frame wait and leaves pending transfers alone. On reconnect it waits for an acknowledged idle and a quiet frame. The game's printer routines take priority while active. Physical Shiny Relay, printer and motor behavior have not been tested.

From the workspace root, these commands rebuild and test the patch. Building requires Python 3.10+ and GBDK-2020 4.6.0 under `PulseLink/.tools/gbdk` or `GBDK_HOME`. The builder verifies the source hash and writes the two named outputs. The tests need the original, the patched copy and PyBoy 2.7.0.

```powershell
python PokemonPinball/build.py
python PokemonPinball/test_patch.py
node --test PokemonPinball/test.mjs
```

The Python test uses simulated replies and compares all 2,600 rendered frames of a Red Field replay with the original. The Node test needs the PulseLink dependencies and a free UDP port 47820. It runs the PyBoy input sequences through the real bridge to a temporary mock Buttplug v4 server on loopback. Neither test loads the player's save or requires a device.
