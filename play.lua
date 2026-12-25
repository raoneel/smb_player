-- Set FILE to the full path of the .r08 replay. See README.md for Mesen setup.
local FILE = "/full/path/to/you_can_see_everything.r08"

local PAD1, PAD2 = 0x4016, 0x4017
local RESET_VECTOR = 0xFFFC
local BYTES_PER_FRAME = 213 * 2  -- VIS in player.py, one byte per pad per latch

local file = assert(io.open(FILE, "rb"))
local data, read_error = file:read("a")
file:close()
assert(data, read_error)
assert(#data >= BYTES_PER_FRAME and #data % 2 == 0, "Incomplete .r08 replay: " .. FILE)

local next_byte, strobe_high, buttons

local function restart()
  next_byte = 1
  strobe_high = false
  buttons = { [PAD1] = 0, [PAD2] = 0 }
end

local function write_strobe(_, value)
  local high = (value & 1) ~= 0
  -- Only the falling edge latches a new pair of controller bytes.
  if strobe_high and not high then
    if next_byte > #data then
      -- Repeat the final packet to hold the last frame on screen.
      next_byte = #data - BYTES_PER_FRAME + 1
    end
    buttons[PAD1], buttons[PAD2] = data:byte(next_byte, next_byte + 1)
    next_byte = next_byte + 2
  end
  strobe_high = high
end

local function read_pad(address, value)
  local open_bus = value & 0xE0  -- Preserve the upper bits supplied by Mesen.
  if strobe_high then
    return open_bus
  end

  -- Shift out the top bit first. Further reads after eight buttons return 1.
  local byte = buttons[address]
  buttons[address] = ((byte << 1) | 1) & 0xFF
  return open_bus | (byte >> 7)
end

restart()
local callback = emu.callbackType
emu.addMemoryCallback(restart, callback.read, RESET_VECTOR)
emu.addMemoryCallback(write_strobe, callback.write, PAD1)
emu.addMemoryCallback(read_pad, callback.read, PAD1, PAD2)
emu.displayMessage("smb_player", #data .. " bytes loaded, now power cycle")
