# Chromatic × Intiface

Use a ModRetro Chromatic to control an haptic device through [Intiface Central](https://intiface.com/). 

![PulseLink ready in simulation](PulseLink/preview.png) ![PulseLink playing the Wave pattern](PulseLink/wave.png)

Both use the Game Boy link port. On a Chromatic, flash a specific firmware into it: [Shiny Relay](https://shinyrelay.com/) that will carry the link bytes over Wi-Fi to a Node.js bridge on your computer. The bridge translates them into vibration commands for one device in Intiface Central. On a PC, the included PyBoy adapter handles the link locally.

**Status** — Both projects have been tested on a ModRetro Chromatic using Shiny Relay firmware with an Intiface Central v3.2.2 server on a PC.

## Demo mode

The demo runs locally with the included homebrew ROM. You can try it without a Chromatic, Intiface Central or a vibration device.

With Node.js 22+ and Python 3.10+ installed, run these commands from the project root.

```powershell
cd PulseLink
npm ci
python -m pip install pyboy==2.7.0
npm run demo
```

Wait for **SIM** (as in SIMULATED), then hold **A**. Use **Left** and **Right** to switch between Steady, Pulse, Wave and Double. **Up** and **Down** adjust the level. Watch the pattern on screen and the commands in the terminal. Press **Enter** to stop playback or **Esc** to quit.

## Play Pokémon Pinball with rumble

The [IPS patch](https://github.com/Erosticode/GameToy/releases/tag/v1.0.0) sends the game's rumble effects directly to the same bridge. Launch the patched game on its own.

1. Supply your own copy of Pokémon Pinball (Europe, Rumble Version, revision 0). Check its SHA-256 against the [supported release](PokemonPinball/README.md).
2. Apply the IPS patch to a copy of the game with an [IPS patcher](https://www.marcrobledo.com/RomPatcher.js/). For the PyBoy adapter, save the result as `PokemonPinball/PokemonPinball-PulseLink.gbc` under the project root.
3. Follow the [Pokémon Pinball guide](PokemonPinball/README.md) to play on a PC or Chromatic. Try **Option → Rumble → Mild** to preview an effect.

The original and patched game ROMs are excluded from this repository.

## Connect a Chromatic

Copy [PulseLink.gbc](https://github.com/Erosticode/GameToy/releases/tag/v1.0.0) or your patched game to a compatible flash cartridge. On a Chromatic running Shiny Relay, join the same trusted network as your computer and select **SYSTEM → LINK CABLE → NEARBY**.

Run `npm start` from `PulseLink/` after installing the Node.js dependencies with `npm ci`. Boot the cartridge and look for **PulseLink ready** in the terminal. This starts in simulation mode.

For physical output, follow the [Intiface Central setup](PulseLink/README.md#run-with-intiface-central) to select a device and start the bridge with `--live`. The default output limit is 30%. Keep UDP port 47820 on your trusted LAN. Read the [output limits and stop behavior](PulseLink/README.md#output-and-limits) before testing.

## Development

- [PulseLink](PulseLink/README.md#build-and-test) includes the C controller ROM, Node.js bridge, PyBoy adapter and tests. The [link protocol](PulseLink/README.md#how-it-works) describes how to send patterns from another ROM.
- [Pokémon Pinball](PokemonPinball/README.md#implementation-and-tests) includes the assembly patch

Rebuilding either project requires GBDK-2020 4.6.0. The demo uses the prebuilt ROM and its matching `PulseLink.sym` file.
