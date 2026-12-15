/*
  RHDB - display unit: Elecrow CrowPanel ESP32 HMI 4.3" (DIS06043H, 480x272)

  Draws whatever the reader unit sends over UART (one JSON object per line, 115200 baud):
    {"t":"screen","kind":"ok","step":3,"title":"...","l1":"...","l2":"..."}
      kind : ready, finger, ok, used, deny, error, info
      step : 1 = card, 2 = finger, 3 = dispense, 0 = no step highlighted
    {"t":"ping"}   heartbeat from the reader (status dot top-right)
  On start-up (and while the reader is silent) it sends {"t":"hello"} so the reader repeats its screen.

  Board settings (CrowPanel, Tools menu):
    Board: ESP32S3 Dev Module | Flash Size: 4MB | Flash Mode: QIO 80MHz
    Partition: Huge APP (3MB No OTA/1MB SPIFFS) | PSRAM: QSPI PSRAM | Upload Speed: 921600

  Libraries: GFX Library for Arduino (moononournation), ArduinoJson (v7)

  Wiring (UART1 connector):
    CrowPanel IO18 (RX) <- DevKitC GPIO15 (TX)
    CrowPanel IO17 (TX) -> DevKitC GPIO16 (RX)
    CrowPanel GND       -  DevKitC GND
*/

#include <Arduino_GFX_Library.h>
#include <ArduinoJson.h>

// ---------- display ----------
#define PIN_BACKLIGHT 2

Arduino_ESP32RGBPanel *bus = new Arduino_ESP32RGBPanel(
  40, 41, 39, 42,            // DE, VSYNC, HSYNC, PCLK
  45, 48, 47, 21, 14,        // R0-R4
  5, 6, 7, 15, 16, 4,        // G0-G5
  8, 3, 46, 9, 1,            // B0-B4
  0, 8, 4, 43,               // HSYNC polarity, front porch, pulse width, back porch
  0, 8, 4, 12,               // VSYNC polarity, front porch, pulse width, back porch
  1, 9000000, false,         // PCLK active neg, pixel clock, big-endian
  0, 0, 480);                // DE idle high, PCLK idle high, bounce buffer

Arduino_RGB_Display *gfx = new Arduino_RGB_Display(480, 272, bus, 0, false);

// ---------- link ----------
#define LINK_RX 18
#define LINK_TX 17
HardwareSerial Link(1);

// ---------- colours (RGB565) ----------
#define BG      0x0862
#define PANEL   0x1905
#define CARD    0x2967
#define WHITE   0xFFFF
#define MUTED   0x94D4
#define DIMLINE 0x3186
#define CYAN    0x065B
#define GREEN   0x362B
#define AMBER   0xF984
#define RED     0xE806
#define BLUE    0x44BF
#define GOLD    0xD52A

// ---------- current screen ----------
char kind[10]  = "info";
int  step      = 0;
char title[48] = "Waiting for reader";
char line1[72] = "Check the UART cable to the reader";
char line2[72] = "";

uint32_t lastRx = 0;
bool     online = false;

// ---------- drawing helpers ----------
void thick(int x0, int y0, int x1, int y1, int w, uint16_t c) {
  float dx = x1 - x0, dy = y1 - y0, L = sqrtf(dx * dx + dy * dy);
  if (L < 1) return;
  float nx = -dy / L * w / 2, ny = dx / L * w / 2;
  gfx->fillTriangle(x0 + nx, y0 + ny, x1 + nx, y1 + ny, x1 - nx, y1 - ny, c);
  gfx->fillTriangle(x0 + nx, y0 + ny, x1 - nx, y1 - ny, x0 - nx, y0 - ny, c);
  gfx->fillCircle(x0, y0, w / 2, c);
  gfx->fillCircle(x1, y1, w / 2, c);
}

void arcBand(int cx, int cy, int r, int th, int d0, int d1, uint16_t c) {
  for (int d = d0; d < d1; d += 4) {
    float a0 = d * DEG_TO_RAD, a1 = min(d + 4, d1) * DEG_TO_RAD;
    int x0o = cx + r * cosf(a0),        y0o = cy + r * sinf(a0);
    int x1o = cx + r * cosf(a1),        y1o = cy + r * sinf(a1);
    int x0i = cx + (r - th) * cosf(a0), y0i = cy + (r - th) * sinf(a0);
    int x1i = cx + (r - th) * cosf(a1), y1i = cy + (r - th) * sinf(a1);
    gfx->fillTriangle(x0o, y0o, x1o, y1o, x0i, y0i, c);
    gfx->fillTriangle(x1o, y1o, x1i, y1i, x0i, y0i, c);
  }
}

uint16_t kindColour() {
  if (!strcmp(kind, "ok"))     return GREEN;
  if (!strcmp(kind, "used"))   return AMBER;
  if (!strcmp(kind, "deny"))   return RED;
  if (!strcmp(kind, "error"))  return RED;
  if (!strcmp(kind, "info"))   return BLUE;
  return CYAN;                 // ready, finger
}

// wrap text into lines of whole words
int drawWrapped(const char *s, int x, int y, int maxW, uint8_t size, uint16_t c, int maxLines) {
  int perLine = maxW / (6 * size);
  int lineH = 8 * size + 6, lines = 0;
  gfx->setTextSize(size);
  gfx->setTextColor(c);
  const char *p = s;
  while (*p && lines < maxLines) {
    int len = strlen(p);
    int take = len;
    if (len > perLine) {
      take = perLine;
      while (take > 0 && p[take] != ' ') take--;
      if (take == 0) take = perLine;
    }
    char buf[80];
    take = min(take, (int)sizeof(buf) - 1);
    memcpy(buf, p, take);
    buf[take] = '\0';
    gfx->setCursor(x, y + lines * lineH);
    gfx->print(buf);
    p += take;
    while (*p == ' ') p++;
    lines++;
  }
  return lines * lineH;
}

// ---------- icons (centre cx, cy) ----------
const int ICX = 98, ICY = 130;

void iconCard() {
  gfx->fillRoundRect(ICX - 56, ICY - 36, 112, 72, 10, CARD);
  gfx->drawRoundRect(ICX - 56, ICY - 36, 112, 72, 10, CYAN);
  gfx->fillRoundRect(ICX - 42, ICY - 12, 24, 19, 3, GOLD);
  gfx->drawFastHLine(ICX - 42, ICY - 3, 24, CARD);
  for (int i = 0; i < 3; i++) arcBand(ICX + 10, ICY - 2, 14 + i * 10, 4, -45, 45, CYAN);
  gfx->fillRoundRect(ICX - 42, ICY + 18, 50, 5, 2, MUTED);
}

void iconFinger() {
  int cx = ICX, cy = ICY + 8;
  for (int r = 12; r <= 52; r += 10) {
    arcBand(cx, cy, r, 4, 190, 350, CYAN);
    if (r >= 32) { arcBand(cx, cy, r, 4, 0, 30, CYAN); arcBand(cx, cy, r, 4, 150, 180, CYAN); }
  }
  thick(cx, cy - 2, cx, cy + 22, 4, CYAN);
}

void iconTick() {
  gfx->fillCircle(ICX, ICY, 54, GREEN);
  thick(ICX - 25, ICY + 2, ICX - 7, ICY + 20, 11, WHITE);
  thick(ICX - 7, ICY + 20, ICX + 26, ICY - 18, 11, WHITE);
}

void iconCross(uint16_t c) {
  gfx->fillCircle(ICX, ICY, 54, c);
  thick(ICX - 20, ICY - 20, ICX + 20, ICY + 20, 11, WHITE);
  thick(ICX + 20, ICY - 20, ICX - 20, ICY + 20, 11, WHITE);
}

void iconWarn() {
  gfx->fillTriangle(ICX, ICY - 56, ICX - 60, ICY + 46, ICX + 60, ICY + 46, AMBER);
  thick(ICX, ICY - 22, ICX, ICY + 12, 10, BG);
  gfx->fillCircle(ICX, ICY + 30, 6, BG);
}

void iconInfo() {
  gfx->fillCircle(ICX, ICY, 54, BLUE);
  gfx->fillCircle(ICX, ICY - 24, 7, WHITE);
  thick(ICX, ICY - 5, ICX, ICY + 27, 11, WHITE);
}

// ---------- screen parts ----------
void drawStatus() {
  uint16_t c = online ? GREEN : RED;
  gfx->fillRect(380, 0, 100, 34, PANEL);
  gfx->setTextSize(1);
  gfx->setTextColor(online ? MUTED : RED);
  gfx->setCursor(394, 14);
  gfx->print(online ? "READER" : "OFFLINE");
  gfx->fillCircle(462, 17, 6, c);
}

void drawSteps() {
  const char *names[3] = {"Card", "Finger", "Dispense"};
  gfx->fillRect(0, 228, 480, 44, PANEL);
  for (int i = 0; i < 3; i++) {
    int s = i + 1, x = 40 + i * 160;
    uint16_t c = DIMLINE;
    if (step > 0 && s < step)  c = GREEN;
    if (step > 0 && s == step) c = kindColour();
    if (i < 2) gfx->fillRect(x + 12, 248, 136, 3, (step > 0 && s < step) ? GREEN : DIMLINE);
    gfx->fillCircle(x, 249, 10, c);
    gfx->setTextSize(1);
    gfx->setTextColor(s <= step ? WHITE : BG);
    gfx->setCursor(x - 2, 246);
    gfx->print(s);
    gfx->setTextColor(s <= step ? WHITE : MUTED);
    gfx->setCursor(x + 16, 246);
    gfx->print(names[i]);
  }
}

void drawScreen() {
  gfx->fillScreen(BG);

  // header
  gfx->fillRect(0, 0, 480, 34, PANEL);
  gfx->setTextSize(2);
  gfx->setTextColor(WHITE);
  gfx->setCursor(12, 10);
  gfx->print("PRESCRIPTION CHECK");
  drawStatus();

  // colour strip under header
  gfx->fillRect(0, 34, 480, 3, kindColour());

  // icon
  if      (!strcmp(kind, "ready"))  iconCard();
  else if (!strcmp(kind, "finger")) iconFinger();
  else if (!strcmp(kind, "ok"))     iconTick();
  else if (!strcmp(kind, "used"))   iconWarn();
  else if (!strcmp(kind, "deny") || !strcmp(kind, "error")) iconCross(RED);
  else                              iconInfo();

  // text
  const int TX = 182, TW = 288;
  uint8_t ts = (strlen(title) * 18 <= TW) ? 3 : 2;
  int y = 62;
  y += drawWrapped(title, TX, y, TW, ts, WHITE, 2) + 8;
  gfx->fillRect(TX, y, 40, 3, kindColour());
  y += 14;
  y += drawWrapped(line1, TX, y, TW, 2, WHITE, 3) + 4;
  if (line2[0]) drawWrapped(line2, TX, y, TW, 2, MUTED, 3);

  drawSteps();
  gfx->flush();
}

// pulsing ring around the fingerprint icon
void animate() {
  static int lastR = 0;
  if (strcmp(kind, "finger") != 0) { lastR = 0; return; }
  int r = 62 + (millis() % 1200) * 10 / 1200;
  if (r == lastR) return;
  if (lastR) gfx->drawCircle(ICX, ICY + 8, lastR, BG);
  gfx->drawCircle(ICX, ICY + 8, r, CYAN);
  lastR = r;
  gfx->flush();
}

// ---------- message handling ----------
void copyField(char *dst, size_t n, const char *src) {
  strncpy(dst, src ? src : "", n - 1);
  dst[n - 1] = '\0';
}

void handleLine(char *line) {
  JsonDocument doc;
  if (deserializeJson(doc, line)) { Serial.printf("Bad JSON: %s\n", line); return; }

  lastRx = millis();
  if (!online) { online = true; drawStatus(); gfx->flush(); }

  const char *t = doc["t"] | "";
  if (!strcmp(t, "ping")) return;
  Serial.printf("RX: %s\n", line);
  if (strcmp(t, "screen") != 0) return;

  copyField(kind,  sizeof(kind),  doc["kind"]  | "info");
  step = doc["step"] | 0;
  copyField(title, sizeof(title), doc["title"] | "");
  copyField(line1, sizeof(line1), doc["l1"]    | "");
  copyField(line2, sizeof(line2), doc["l2"]    | "");
  drawScreen();
}

void pollLink() {
  static char buf[300];
  static size_t n = 0;
  while (Link.available()) {
    char c = Link.read();
    if (c == '\r') continue;
    if (c == '\n') { buf[n] = '\0'; if (n) handleLine(buf); n = 0; }
    else if (n < sizeof(buf) - 1) buf[n++] = c;
    else n = 0;
  }
}

// ---------- setup / loop ----------
void setup() {
  Serial.begin(115200);
  Serial.println("\nRHDB display unit");

  pinMode(PIN_BACKLIGHT, OUTPUT);
  digitalWrite(PIN_BACKLIGHT, HIGH);
  if (!gfx->begin()) Serial.println("gfx->begin() FAILED - check PSRAM = QSPI PSRAM");

  Link.begin(115200, SERIAL_8N1, LINK_RX, LINK_TX);
  drawScreen();
  Link.print("{\"t\":\"hello\"}\n");
}

void loop() {
  static uint32_t lastHello = 0;
  pollLink();

  // reader silent for 5 s -> offline, keep asking for the current screen
  if (online && millis() - lastRx > 5000) { online = false; drawStatus(); gfx->flush(); }
  if (!online && millis() - lastHello > 2000) { Link.print("{\"t\":\"hello\"}\n"); lastHello = millis(); }

  animate();
  delay(10);
}
