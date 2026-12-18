// PulseLink for Game Boy Color. Normal link-port speed, internal clock.
// No firmware-specific registers, no blocking on a pending exchange.
#include <gb/gb.h>
#include <gb/cgb.h>
#include <stdint.h>

typedef struct {
    uint8_t x, y, w, h;
    const uint8_t *map;
} Block;
#include "tiles.h"

enum { OFFLINE, SIM, LIVE };
enum { PROBE, CONFIRM, IDLE, READY };
static uint8_t stage, link, busy, elapsed, cooldown;
static uint8_t shape = 2, speed_id = 1, level = 3;
static uint8_t previous, held, active, stop_due, phase;
static const uint8_t periods[] = {120, 60, 30};
volatile uint8_t sent_byte;

static void draw(const Block *block, uint8_t variant) {
    uint8_t n = block->w * block->h;
    const uint8_t *data = block->map + ((uint16_t)n * 2 * variant);
    set_bkg_tiles(block->x, block->y, block->w, block->h, data);
    set_bkg_attributes(block->x, block->y, block->w, block->h, data + n);
}

static void screen_init(void) {
    DISPLAY_OFF;
    HIDE_WIN;
    set_bkg_palette(0, 8, colors);
    set_sprite_palette(0, 1, colors + 4);
    set_bkg_data(0, 128, patterns);
    set_bkg_data(128, 128, patterns + 2048);
    VBK_REG = 1;
    set_bkg_data(0, BANK1_COUNT, patterns + 4096);
    fill_bkg_rect(0, 0, 20, 18, 0);
    VBK_REG = 0;
    fill_bkg_rect(0, 0, 20, 18, 0);
    set_sprite_data(0, 1, cursor);
    set_sprite_tile(0, 0);
    set_sprite_prop(0, 0);
    draw(&brand, 0);
    draw(&caption, 0);
    draw(&badge, OFFLINE);
    draw(&graph, shape);
    draw(&pattern, shape);
    draw(&speed, speed_id);
    draw(&value, level - 1);
    draw(&meter, level - 1);
    draw(&pulse_key, 0);
    draw(&toggle_key, 0);
    SHOW_BKG;
    SHOW_SPRITES;
    DISPLAY_ON;
}

static void set_link(uint8_t kind) {
    if (link == kind) return;
    // Drop both sources on a link change, including presses on this frame.
    active = 0;
    previous |= held & (J_A | J_B);
    link = kind;
    draw(&badge, link);
}

static void resync(void) {
    stage = PROBE;
    set_link(OFFLINE);
    cooldown = 10;
}

// The PyBoy adapter hooks the instruction after the read of SB. On a
// Chromatic the FPGA has already filled the register.
void receive_reply(void) {
    uint8_t reply = SB_REG;
    if (stage == PROBE && reply == 0x4c) stage = CONFIRM;
    else if (stage == CONFIRM && reply == 0x21) stage = IDLE;
    else if (stage >= IDLE) {
        uint8_t base = reply - (sent_byte ? 1 : 0);
        if (base == 0xa1 || base == 0xb1) {
            uint8_t kind = base == 0xa1 ? LIVE : SIM;
            if (stage == READY && kind != link) resync();
            else {
                stage = READY;
                set_link(kind);
            }
        } else resync();
    } else resync();
}

static void cable_poll(void) {
    if (cooldown) cooldown--;
    if (!busy) return;
    if (!(SC_REG & 0x80)) {
        busy = 0;
        if (elapsed < 26) receive_reply();
        else resync();
    } else if (elapsed < 26 && ++elapsed == 26) {
        // Leave an outstanding transfer alone until SC clears. The firmware
        // has its own hardware timeout and SB writes can stall the processor.
        resync();
    }
}

static void cable_send(void) {
    uint8_t out = 0;
    if (busy) return;
    if (stage == PROBE) out = 0x50;
    else if (stage == CONFIRM) out = 0x4b;
    else if (stage == READY && active && !stop_due) {
        out = 0x80 + shape * 30 + speed_id * 10 + level - 1;
    }
    if (cooldown && (stage == PROBE || out == sent_byte)) return;
    stop_due = 0;
    sent_byte = out;
    SB_REG = out;
    SC_REG = 0x81;
    busy = elapsed = 1;
    cooldown = 6;
}

static void controls(void) {
    uint8_t pressed = held & ~previous;
    uint8_t was_active = active;
    // Each button needs a fresh press after Start, even if it stays held.
    if (held & J_START) {
        active = 0;
        if ((pressed & J_START) && stage == READY) cooldown = 0;
    } else {
        if (pressed & J_A) active |= J_A;
        if (!(held & J_A)) active &= ~J_A;
        if (pressed & J_B) active ^= J_B;
    }
    // Preserve a stop across an in-flight exchange and a quick restart.
    if (was_active && !active) stop_due = 1;
    if (pressed & (J_LEFT | J_RIGHT)) {
        shape = (shape + ((pressed & J_RIGHT) ? 1 : 3)) & 3;
        phase = 0;
        draw(&graph, shape);
        draw(&pattern, shape);
    }
    if (pressed & J_SELECT) {
        if (++speed_id == 3) speed_id = 0;
        phase = 0;
        draw(&speed, speed_id);
    }
    if (pressed & (J_UP | J_DOWN)) {
        if ((pressed & J_UP) && level < 10) level++;
        if ((pressed & J_DOWN) && level > 1) level--;
        draw(&value, level - 1);
        draw(&meter, level - 1);
    }
    previous = held;
}

static void animate(void) {
    static uint8_t displayed;
    uint8_t changed = displayed ^ active;
    if (changed & J_A) draw(&pulse_key, (active & J_A) ? 1 : 0);
    if (changed & J_B) draw(&toggle_key, (active & J_B) ? 1 : 0);
    displayed = active;
    if (active) {
        uint8_t period = periods[speed_id];
        uint8_t pos = ((uint16_t)phase * 64) / period;
        move_sprite(0, 16 + pos + 8 - 4, 24 + dot_y[shape * 128u + pos] + 16 - 3);
        if (++phase >= period * 2u) phase = 0;
    } else {
        phase = 0;
        hide_sprite(0);
    }
}

void main(void) {
    set_interrupts(VBL_IFLAG);
    screen_init();
    for (;;) {
        vsync();
        held = joypad();
        cable_poll();
        controls();
        cable_send();
        animate();
    }
}
