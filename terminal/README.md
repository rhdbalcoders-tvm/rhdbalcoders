# Counter terminal firmware

| Folder | Board | What it is |
|---|---|---|
| `reader/` | ESP32-S3 DevKitC (N8R2) | NFC (PN532), fingerprint (R503), LED bar, buzzer, JSON link to the display |
| `display/` | Elecrow CrowPanel 4.3" (DIS06043H) | Screens driven by the reader's JSON messages |
| `tests/` | either | Standalone tests for the R503, the display and the buzzer |

Each sketch lists its Arduino board settings, libraries and wiring at the top.
Arduino IDE keeps one set of Tools settings per window, so open the two boards in separate windows.

**Not yet connected to the cloud.** The reader currently matches cards and fingers locally (demo mode).
Phase 5 connects it to the Supabase `lookup` / `dispense_prescription` functions.

Pins (DevKitC): PN532 SDA 9 / SCL 8 · LED DIN 14 · R503 TX17→brown(RXD) RX18←yellow(TXD) WAKE 6 ·
display link TX15 / RX16 · buzzer 21. JST sockets: pin 1 GND, pin 2 3V3 on every socket.
