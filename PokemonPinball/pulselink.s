; Pokemon Pinball, European multilingual release. Absolute ROM0 overlays.
; Keep the game's display interrupt timing and use its frame wait for I/O.
.module pinball
.area PATCH (ABS)

MASK    = 0xd817        ; rotating eight-frame motor pattern
OPTION  = 0xd928        ; 0 strong, 1 mild, 2 off
PRINT   = 0xd8f2        ; game owns the serial port while printing
RESET   = 0xdabb        ; soft reset requested

; Free high RAM in this revision. Boot clears it along with the game's HRAM.
SENT    = 0xffcb        ; most recent PulseLink byte
AGE     = 0xffcc        ; zero when no reply is pending
DELAY   = 0xffcd        ; frames to next refresh or discovery
KIND    = 0xffce        ; accepted idle reply, 0 until synchronized
ARMED   = 0xffcf        ; require a quiet frame after connecting
LEVEL   = 0xffd0        ; smoothed request
HOLD    = 0xffd1        ; minimum pulse duration remaining
STOP_DUE = 0xffd2       ; preserve a stop across a delayed play ACK
SHADOW  = 0xffd3        ; inert replacement for the cartridge motor bit

; Redirect the VBlank motor bit and both mid-frame cutoffs to high RAM.
; The original interrupt still rotates MASK, with the same cycle count.
.org 0x0389
    ld hl,#SHADOW

.org 0x03cb
    ; Soft reset does not clear HRAM. Leave a held transfer alone.
    call disconnect
    nop

; RST $10 is about to clear its VBlank counter. Keep its wait loop intact.
.org 0x045b
    jp frame_wait

.org 0x1099
    ld hl,#SHADOW
.org 0x1199
    ld hl,#SHADOW

.org 0x1b78
    call printer_init

.org 0x3000
frame_wait:
    xor a
    ldh (0xffb8),a
    push bc
    push de
    call frame
    pop de
    pop bc
    ld hl,#0xffb8
    ; Align the normal idle path to the original 24-clock polling loop.
    nop
    jp 0x0460

printer_init:
    ; Reserve the port before the original printer initialization. Clear
    ; any pending PulseLink serial IRQ before the game enables that IRQ.
    ld a,#1
    ld (PRINT),a
    call disconnect
    call 0x17a2
    ld hl,#0xff0f
    res 3,(hl)
    ret

disconnect:
    ld a,#10
    ldh (DELAY),a
    xor a
    ldh (AGE),a
    ldh (KIND),a
    ldh (ARMED),a
    ldh (LEVEL),a
    ldh (HOLD),a
    ldh (STOP_DUE),a
    ret

frame:
    call sample
    ld a,(RESET)
    or a
    jp nz,disconnect
    ld a,(PRINT)
    or a
    jp nz,disconnect
    ldh a,(0xffff)
    bit 3,a
    jp nz,disconnect

    ld hl,#DELAY
    ld a,(hl)
    or a
    jr z,poll
    dec (hl)
poll:
    ; Never rewrite SB or SC while Shiny Relay holds the master transfer.
    ldh a,(0xff02)
    bit 7,a
    jr z,available
    ld a,c
    or a
    jr nz,waiting
    ldh a,(SENT)
    and #0x80
    ldh (STOP_DUE),a
waiting:
    ld hl,#AGE
    ld a,(hl)
    or a
    ret z
    inc (hl)
    cp #25
    ret c
    jp disconnect

available:
    ldh a,(AGE)
    or a
    jr z,choose
    xor a
    ldh (AGE),a
    ld hl,#0xff0f
    res 3,(hl)
    ldh a,(SENT)
    ld b,a
    ldh a,(0xff01)
reply:
    ld d,a
    ld a,b
    cp #0x50
    jr z,probe_reply
    cp #0x4b
    jr z,confirm_reply

    ; Convert play ACKs to idle ACKs, checking the same peer mode on
    ; every exchange. Only an acknowledged idle can establish a link.
    or a
    jr z,check_kind
    dec d
check_kind:
    ldh a,(KIND)
    or a
    jr nz,compare_kind
    ld a,d
    cp #0xa1
    jr z,connected
    cp #0xb1
    jp nz,disconnect
connected:
    ldh (KIND),a
    jr choose
compare_kind:
    cp d
    jp nz,disconnect

choose:
    ldh a,(KIND)
    or a
    jr z,discover
    ldh a,(STOP_DUE)
    or a
    jr nz,silence
    ldh a,(ARMED)
    or a
    jr nz,ready
    ld a,c
    or a
    jr nz,silence
    inc a
    ldh (ARMED),a
silence:
    ld c,#0
ready:
    ldh a,(SENT)
    cp c
    jr nz,changed
    ldh a,(DELAY)
    or a
    ret nz
changed:
    ld a,c
    jr send

discover:
    ldh a,(DELAY)
    or a
    ret nz
    ld a,#0x50
    jr send
probe_reply:
    ld a,d
    cp #0x4c
    jp nz,disconnect
    ld a,#0x4b
    jr send
confirm_reply:
    ld a,d
    cp #0x21
    jp nz,disconnect
    xor a
send:
    ldh (SENT),a
    ldh (0xff01),a
    ld a,#0x81
    ldh (0xff02),a
    xor a
    ldh (STOP_DUE),a
    ld a,#1
    ldh (AGE),a
    ld a,#6
    ldh (DELAY),a
    ret

; Return C = idle or PulseLink Steady at a level relative to --limit.
; Convert duty cycle to amplitude so 30 Hz patterns survive a slow link.
sample:
    ld a,(OPTION)
    cp #2
    jr nc,off
    ld b,a
    ld a,(MASK)
    or a
    jr z,quiet
    ld e,a
    and #15
    ld hl,#bits
    add a,l
    ld l,a
    ld c,(hl)
    ld a,e
    swap a
    and #15
    add a,#<bits
    ld l,a
    ld a,(hl)
    add a,c
    ld hl,#strength
    add a,l
    ld l,a
    ld a,(hl)
    bit 0,b
    jr z,encode
    inc a
    srl a
encode:
    add a,#0x7f
    ld c,a
    ldh a,(LEVEL)
    cp c
    jr z,decay
    ld a,c
    ldh (LEVEL),a
    ld a,#8             ; first frame plus eight more gives about 150 ms
    ldh (HOLD),a
    ret
quiet:
    ldh a,(HOLD)
    or a
    jr z,off
    ldh a,(LEVEL)
    ld c,a
decay:
    ld hl,#HOLD
    ld a,(hl)
    or a
    ret z
    dec (hl)
    ret
off:
    xor a
    ldh (HOLD),a
    ldh (LEVEL),a
    ld c,a
    ret

; Both tables stay within a page so the index can be added to L alone.
.org 0x3200
bits:
    .db 0,1,1,2,1,2,2,3,1,2,2,3,2,3,3,4
strength:
    .db 0,2,3,4,5,6,8,9,10
