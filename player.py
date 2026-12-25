"""Assemble the NES video player and pack its controller inputs for play.lua."""

# Each frame loads one packet while drawing the picture. During vertical blank
# the player writes two runs to video memory per audio sample.
VIS = 213  # Bytes read from each controller during visible rendering
RUNS = 28  # Runs of consecutive VRAM writes per packet
RUN = 5  # Data bytes following each two-byte VRAM address
VBLANK_SAMPLES = RUNS // 2 + 2  # One extra sample before and after the loop
SAMPLES_PER_FRAME = VBLANK_SAMPLES + VIS
CYCLES_PER_SAMPLE = 130
NAMETABLE_SIZE = 0x400
BUF = 0x0200 - VIS  # Last VIS bytes of the 6502 stack page

# Only the instructions and addressing modes used by the player.
OPS = {
    "lda": {"imm": 0xA9, "zp": 0xA5, "abs": 0xAD},
    "sta": {"zp": 0x85, "abs": 0x8D, "absx": 0x9D, "absy": 0x99},
    "ldx": {"imm": 0xA2},
    "ldy": {"imm": 0xA0},
    "cpx": {"abs": 0xEC},
    "cpy": {"imm": 0xC0},
    "bit": {"zp": 0x24, "abs": 0x2C},
    "rol": {"zp": 0x26, "a": 0x2A},
    "lsr": {"a": 0x4A},
    "dec": {"zp": 0xC6},
    "jmp": {"abs": 0x4C},
    "jsr": {"abs": 0x20},
    "bcc": {"rel": 0x90},
    "bne": {"rel": 0xD0},
    "bpl": {"rel": 0x10},
    "inx": {"": 0xE8},
    "iny": {"": 0xC8},
    "dey": {"": 0x88},
    "pla": {"": 0x68},
    "txs": {"": 0x9A},
    "rts": {"": 0x60},
    "nop": {"": 0xEA},
}


def assemble(src: str, org: int) -> bytes:
    """Assemble 6502 instructions at org. Semicolons separate instructions.

    Use # for immediates, < for zero-page addresses and $ for hex numbers.
    The first pass measures label addresses so the second can resolve jumps.
    """
    labels = {}
    lines = [line.strip() for line in src.replace(";", "\n").splitlines()]

    def value(token):
        if token.startswith("$"):
            return int(token[1:], 16)
        if token.isdigit():
            return int(token)
        return labels.get(token, org) if first_pass else labels[token]

    for first_pass in (True, False):
        out = bytearray()
        for line in lines:
            if not line:
                continue
            if line.endswith(":"):
                labels[line[:-1]] = org + len(out)
                continue

            op, _, arg = line.partition(" ")
            modes = OPS[op]
            if arg in ("", "a"):
                out.append(modes[arg])
            elif arg.startswith("#"):
                out.extend((modes["imm"], value(arg[1:]) & 0xFF))
            elif "rel" in modes:
                # Branch offsets are relative to the next instruction.
                offset = value(arg) - (org + len(out) + 2)
                if not first_pass and not -128 <= offset <= 127:
                    raise ValueError(f"branch out of range: {line}")
                out.extend((modes["rel"], offset & 0xFF))
            elif arg.startswith("<"):
                out.extend((modes["zp"], value(arg[1:])))
            else:
                address, _, index = arg.partition(",")
                out.append(modes["abs" + index])
                out.extend(value(address).to_bytes(2, "little"))
    return bytes(out)


# takeover.r08 already installs this 32-byte loader at $0080. It reads
# 256 bytes from pad 1 into $0200 and jumps there, so stream() starts at stage 2.
STAGE1 = assemble(
    """
    ldx #0
byte:
    lda #1; sta $4016; sta <$00
    lsr a; sta $4016
bit:
    lda $4016; lsr a; rol <$00
    bcc bit
    lda <$00; sta $0200,x
    inx; bne byte
    jmp $0200
    """,
    org=0x0080,
)

# With X = $40, CPX sets carry for a released button ($40) and clears it
# for a pressed button ($41). The encoder inverts these bytes accordingly.
LATCH = "lda #1; sta $4016; lsr a; sta $4016"
READ_PAD1 = "cpx $4016; rol a; " * 8
READ_PAD2 = "cpx $4017; rol a; " * 8

# Load the kernel at $0300, both nametables at $2000, the palette at $3F00,
# and the first video packet in the stack page before enabling rendering.
STAGE2 = assemble(
    f"""
    lda #0; sta $2000; sta $2001; sta $4015; sta $4010
    ldx #$20; txs
    ldx #$40; ldy #0
load_kernel:
    jsr pair
    lda <$01; sta $0300,y
    iny; bne load_kernel

    lda $2002
    lda #$20; sta $2006
    lda #0; sta $2006
    lda #4; sta <$02
load_nametables:
    jsr pair
    lda <$01; sta $2007
    lda <$03; sta $2007
    iny; bne load_nametables
    dec <$02; bne load_nametables

    lda #$3f; sta $2006
    lda #0; sta $2006
load_palette:
    jsr pair
    lda <$01; sta $2007
    iny; cpy #32; bne load_palette

    ldy #0
load_packet:
    jsr pair
    lda <$03; sta ${BUF:x},y
    iny; cpy #{VIS}; bne load_packet

    bit $2002
wait_vblank:
    bit $2002; bpl wait_vblank
    lda #0; sta $2006; sta $2006; sta $2005; sta $2005
    lda #$10; sta $2000
    lda #$0a; sta $2001
    jmp $0300

pair:
    {LATCH}
    {READ_PAD1} sta <$01
    {READ_PAD2} sta <$03
    rts
    """,
    org=0x0200,
)

# PLA pulls bytes in packet order when the stack pointer starts just below BUF.
# Each run sets the PPU address ($2006) then writes consecutive bytes ($2007).
RUN_CODE = "pla; sta $2006; " * 2 + "pla; sta $2007; " * RUN

# The delays, NOPs and BIT keep samples 130 CPU cycles apart in the loops.
# During visible rendering, pad 2 fills the next packet while pad 1 feeds
# the audio DAC ($4011). During vblank, audio comes from the packet itself.
KERNEL = assemble(
    f"""
frame:
    ldy #18
delay_poll:
    dey; bne delay_poll
    nop
poll:
    bit $2002; bpl poll

    ldx #{(BUF - 1) & 0xFF}; txs
    pla; sta $4011
    pla; sta <$02
    ldy #22
delay_writes:
    dey; bne delay_writes
    nop
    ldy #{RUNS // 2}
vblank:
    pla; sta $4011
    {RUN_CODE * 2}
    nop; bit <$00
    dey; bne vblank

    pla; sta $4011
    lda <$02; sta $2000
    lda #0; sta $2005; sta $2005
    ldx #$40; ldy #0
visible:
    {LATCH}
    {READ_PAD2} sta ${BUF:x},y
    nop; nop; nop
    {READ_PAD1} sta $4011
    iny; cpy #{VIS}; bne visible
    jmp frame
    """,
    org=0x0300,
)


def stream(nametables, palette, packets, samples) -> bytes:
    """Return interleaved pad 1 and pad 2 bytes, first button in the high bit.

    Stage 2 preloads packet 0. Frame f plays samples[f] while the kernel
    reads packets[f + 1], so the encoder supplies one extra packet.
    """

    def invert(value):
        return ~int(value) & 0xFF

    if len(packets) != len(samples) + 1 or any(len(packet) != VIS for packet in packets):
        raise ValueError(f"expected one initial packet and one {VIS}-byte packet per frame")

    # Stage 1 reads bits directly. All later reads use the inverted CPX loop.
    out = bytearray()
    for byte in STAGE2.ljust(256, b"\0"):
        out.extend((byte, 0))
    for byte in KERNEL.ljust(256, b"\0"):
        out.extend((invert(byte), 0xFF))

    # Both pads contribute to nametables, so the bytes are already interleaved.
    tables = bytes(nametables)
    if len(tables) != 2 * NAMETABLE_SIZE or len(palette) != 32:
        raise ValueError("expected two nametables and a 32-byte palette")
    out.extend(invert(byte) for byte in tables)
    for color in palette:
        out.extend((invert(color), 0xFF))
    for byte in packets[0]:
        out.extend((0xFF, invert(byte)))

    for packet, frame_samples in zip(packets[1:], samples):
        if len(frame_samples) != VIS:
            raise ValueError(f"expected {VIS} visible samples per frame")
        for sample, byte in zip(frame_samples, packet):
            out.extend((invert(sample), invert(byte)))
    return bytes(out)
