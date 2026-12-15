/*
  CrowPanel ESP32 HMI 4.3" (DIS06043H, 480x272) - standalone display + touch test
  Nothing else connected. Just USB-C.

  Board settings (Tools menu):
    Board:            ESP32S3 Dev Module
    Flash Mode:       QIO 80MHz
    Flash Size:       4MB (32Mb)
    Partition Scheme: Huge APP (3MB No OTA/1MB SPIFFS)
    PSRAM:            QSPI PSRAM
    Upload Speed:     921600

  Libraries: GFX Library for Arduino (moononournation), XPT2046_Touchscreen (Paul Stoffregen)

  What it does:
    1. Colour test: red, green, blue, white, black (1 s each)
    2. Text screen with a frame around the edge (checks size/alignment)
    3. Touch test: touch the screen -> a dot is drawn there,
       raw touch values are printed on screen and in Serial Monitor (115200)
       Tap the "CLEAR" box (top-right) to wipe the dots.
*/

#include <Arduino_GFX_Library.h>
#include <SPI.h>
#include <XPT2046_Touchscreen.h>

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

Arduino_RGB_Display *gfx = new Arduino_RGB_Display(480, 272, bus, 0, true);

// touch
#define TOUCH_SCK   12
#define TOUCH_MISO  13
#define TOUCH_MOSI  11
#define TOUCH_CS    0
#define TOUCH_IRQ   36
SPIClass touchSPI(HSPI);
XPT2046_Touchscreen ts(TOUCH_CS, TOUCH_IRQ);

// raw -> screen mapping (from Elecrow's example; adjust if dots land in the wrong place)
#define TOUCH_MAP_X1 4000
#define TOUCH_MAP_X2 100
#define TOUCH_MAP_Y1 100
#define TOUCH_MAP_Y2 4000

#define C_BLACK 0x0000
#define C_WHITE 0xFFFF
#define C_RED   0xF800
#define C_GREEN 0x07E0
#define C_BLUE  0x001F
#define C_YELL  0xFFE0
#define C_DARK  0x18E3

void drawTouchScreen() {
  gfx->fillScreen(C_BLACK);
  gfx->drawRect(0, 0, 480, 272, C_WHITE);
  gfx->setTextSize(2);
  gfx->setTextColor(C_WHITE);
  gfx->setCursor(10, 10);
  gfx->print("Touch test - draw on the screen");
  gfx->fillRect(400, 40, 70, 34, C_RED);
  gfx->setCursor(408, 49);
  gfx->print("CLEAR");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\nCrowPanel 4.3 display test");

  pinMode(PIN_BACKLIGHT, OUTPUT);
  digitalWrite(PIN_BACKLIGHT, HIGH);

  if (!gfx->begin()) {
    Serial.println("gfx->begin() FAILED - check PSRAM = QSPI PSRAM");
  } else {
    Serial.println("Display OK");
  }

  // 1. colour test
  uint16_t colours[] = {C_RED, C_GREEN, C_BLUE, C_WHITE, C_BLACK};
  const char *names[] = {"RED", "GREEN", "BLUE", "WHITE", "BLACK"};
  for (int i = 0; i < 5; i++) {
    gfx->fillScreen(colours[i]);
    Serial.printf("Colour: %s\n", names[i]);
    delay(1000);
  }

  // 2. text + frame
  gfx->fillScreen(C_BLACK);
  gfx->drawRect(0, 0, 480, 272, C_YELL);      // should touch all 4 edges
  gfx->setTextColor(C_WHITE);
  gfx->setTextSize(4);
  gfx->setCursor(60, 90);
  gfx->print("DISPLAY OK");
  gfx->setTextSize(2);
  gfx->setCursor(110, 150);
  gfx->print("480 x 272  CrowPanel 4.3");
  delay(2500);

  // 3. touch
  touchSPI.begin(TOUCH_SCK, TOUCH_MISO, TOUCH_MOSI, TOUCH_CS);
  ts.begin(touchSPI);
  ts.setRotation(0);
  drawTouchScreen();
  Serial.println("Touch the screen...");
}

void loop() {
  if (ts.touched()) {
    TS_Point p = ts.getPoint();
    int x = constrain(map(p.x, TOUCH_MAP_X1, TOUCH_MAP_X2, 0, 479), 0, 479);
    int y = constrain(map(p.y, TOUCH_MAP_Y1, TOUCH_MAP_Y2, 0, 271), 0, 271);

    if (x > 400 && y > 40 && y < 74) {         // CLEAR box
      drawTouchScreen();
      delay(300);
      return;
    }

    gfx->fillCircle(x, y, 4, C_GREEN);

    // raw values readout (bottom-left)
    gfx->fillRect(1, 240, 300, 30, C_DARK);
    gfx->setTextSize(2);
    gfx->setTextColor(C_WHITE);
    gfx->setCursor(8, 247);
    gfx->printf("raw %4d,%4d  xy %3d,%3d", p.x, p.y, x, y);

    Serial.printf("raw x=%d y=%d z=%d  ->  screen x=%d y=%d\n", p.x, p.y, p.z, x, y);
  }
  delay(10);
}
