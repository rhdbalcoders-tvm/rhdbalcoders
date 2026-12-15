/*
  Step: R503 fingerprint sensor - standalone test (ESP32-S3 DevKitC)
  Nothing else needs to be connected.

  Board settings: ESP32S3 Dev Module | USB CDC On Boot: Enabled | Flash Size: 8MB
                  PSRAM: Disabled | Partition: 8M with spiffs
  Library:        Adafruit Fingerprint Sensor Library (Library Manager)

  Wiring (R503 wire colours per the datasheet - check yours match):
    Red    (VCC 3.3V)      -> 3V3          NEVER 5V
    White  (touch 3.3V)    -> 3V3
    Black  (GND)           -> GND
    Green  (RXD, into R503)-> GPIO17  (ESP TX)
    Yellow (TXD, out of R503) -> GPIO18 (ESP RX)
    Blue   (WAKEUP)        -> GPIO6   (optional: finger-touch signal)

  What it does:
    - Finds the sensor (tries common baud rates, and swapped TX/RX if needed)
    - Prints sensor info and how many fingers are stored
    - Cycles the LED ring through every colour code
    - Then sits in MATCH mode: put a finger on -> prints the matched ID or "no match"
    - Prints when the WAKE line changes (finger touch detected)

  Serial Monitor: 115200 baud, line ending "Newline". Commands:
    enroll N     save a finger as ID N (1-200)
    delete N     delete ID N
    count        how many fingers are stored
    info         sensor parameters
    led          run the LED ring colour test again
    match        toggle match mode on/off
    empty yes    delete ALL stored fingers
*/

#include <Adafruit_Fingerprint.h>

#define PIN_FP_TX    17     // ESP TX -> R503 green (RXD)
#define PIN_FP_RX    18     // ESP RX <- R503 yellow (TXD)
#define PIN_FP_WAKE  6      // R503 blue (WAKEUP), optional

HardwareSerial       FPSerial(1);
Adafruit_Fingerprint finger(&FPSerial);

bool     matchMode = true;
int      lastWake  = -1;
uint32_t lastNoMatchMs = 0;

void printCount();

// ---------- connection ----------
bool tryConnect(uint32_t baud, int rx, int tx) {
  FPSerial.end();
  FPSerial.begin(baud, SERIAL_8N1, rx, tx);
  delay(300);
  return finger.verifyPassword();
}

bool findSensor() {
  const uint32_t bauds[] = {57600, 115200, 9600, 19200, 38400};
  Serial.println("Looking for R503 at 57600 baud (factory default)...");
  delay(700);                                   // sensor needs ~1 s after power-up
  if (tryConnect(57600, PIN_FP_RX, PIN_FP_TX)) {
    Serial.println("R503 FOUND (57600, wiring correct)");
    return true;
  }

  Serial.println("  Not at 57600 - trying other baud rates...");
  for (uint32_t b : bauds) {
    if (tryConnect(b, PIN_FP_RX, PIN_FP_TX)) {
      Serial.printf("R503 FOUND at %lu baud (it was changed from the default)\n", (unsigned long)b);
      return true;
    }
  }

  Serial.println("  Still nothing - trying with TX/RX swapped...");
  for (uint32_t b : bauds) {
    if (tryConnect(b, PIN_FP_TX, PIN_FP_RX)) {
      Serial.printf("R503 FOUND, but GREEN and YELLOW ARE SWAPPED (%lu baud).\n", (unsigned long)b);
      Serial.println("  Swap the green and yellow wires so it matches the wiring table.");
      return true;
    }
  }
  return false;
}

// ---------- info ----------
void printInfo() {
  if (finger.getParameters() == FINGERPRINT_OK) {
    Serial.println("--- Sensor info ---");
    Serial.printf("  Capacity:        %d fingers\n", finger.capacity);
    Serial.printf("  Security level:  %d (1 = loose, 5 = strict)\n", finger.security_level);
    Serial.printf("  Baud rate:       %lu\n", (unsigned long)finger.baud_rate);
    Serial.printf("  Packet length:   %d bytes\n", finger.packet_len);
  } else {
    Serial.println("Could not read parameters");
  }
  printCount();
}

void printCount() {
  if (finger.getTemplateCount() == FINGERPRINT_OK)
    Serial.printf("  Stored fingers:  %d\n", finger.templateCount);
  else
    Serial.println("  Could not read finger count");
}

// ---------- LED ring ----------
void ledTest() {
  const char *names[] = {"", "red", "blue", "purple", "green", "yellow", "cyan", "white"};
  Serial.println("--- LED ring test (note which colours actually light) ---");
  for (uint8_t c = 1; c <= 7; c++) {
    Serial.printf("  colour %d: %s\n", c, names[c]);
    finger.LEDcontrol(FINGERPRINT_LED_ON, 0, c);
    delay(700);
  }
  Serial.println("  breathing blue");
  finger.LEDcontrol(FINGERPRINT_LED_BREATHING, 100, FINGERPRINT_LED_BLUE);
  delay(2500);
  Serial.println("  flashing red x3");
  finger.LEDcontrol(FINGERPRINT_LED_FLASHING, 25, FINGERPRINT_LED_RED, 3);
  delay(1500);
  finger.LEDcontrol(FINGERPRINT_LED_OFF, 0, FINGERPRINT_LED_BLUE);
  Serial.println("  LED test done (the R503 has red/blue/purple; newer versions add more colours)");
}

// ---------- enrol ----------
bool captureTo(uint8_t slot, uint32_t timeoutMs) {
  uint32_t t0 = millis();
  while (millis() - t0 < timeoutMs) {
    uint8_t r = finger.getImage();
    if (r == FINGERPRINT_OK) {
      r = finger.image2Tz(slot);
      if (r == FINGERPRINT_OK) return true;
      Serial.println("  Image unclear - press flatter and try again");
    }
    delay(50);
  }
  return false;
}

void enroll(uint16_t id) {
  Serial.printf("\n=== Enrolling ID %d ===\n", id);
  Serial.println("Place finger on the sensor...");
  finger.LEDcontrol(FINGERPRINT_LED_BREATHING, 100, FINGERPRINT_LED_BLUE);
  if (!captureTo(1, 15000)) { Serial.println("FAILED: no finger within 15 s"); goto fail; }
  Serial.println("  Scan 1 OK. Lift your finger.");
  finger.LEDcontrol(FINGERPRINT_LED_ON, 0, FINGERPRINT_LED_PURPLE);
  while (finger.getImage() != FINGERPRINT_NOFINGER) delay(50);

  Serial.println("Place the SAME finger again...");
  finger.LEDcontrol(FINGERPRINT_LED_BREATHING, 100, FINGERPRINT_LED_BLUE);
  if (!captureTo(2, 15000)) { Serial.println("FAILED: no finger within 15 s"); goto fail; }
  Serial.println("  Scan 2 OK.");

  if (finger.createModel() != FINGERPRINT_OK) { Serial.println("FAILED: the two scans did not match - try again"); goto fail; }
  if (finger.storeModel(id) != FINGERPRINT_OK) { Serial.println("FAILED: could not store in sensor"); goto fail; }

  Serial.printf("SUCCESS: finger saved as ID %d\n", id);
  finger.LEDcontrol(FINGERPRINT_LED_FLASHING, 25, FINGERPRINT_LED_BLUE, 2);
  printCount();
  return;

fail:
  finger.LEDcontrol(FINGERPRINT_LED_FLASHING, 25, FINGERPRINT_LED_RED, 3);
}

// ---------- match ----------
void checkMatch() {
  uint8_t r = finger.getImage();
  if (r == FINGERPRINT_NOFINGER) return;
  if (r != FINGERPRINT_OK) return;
  if (finger.image2Tz() != FINGERPRINT_OK) { Serial.println("Image unclear, try again"); return; }

  r = finger.fingerSearch();
  if (r == FINGERPRINT_OK) {
    Serial.printf("MATCH: ID %d  (confidence %d)\n", finger.fingerID, finger.confidence);
    finger.LEDcontrol(FINGERPRINT_LED_FLASHING, 25, FINGERPRINT_LED_BLUE, 2);
  } else if (r == FINGERPRINT_NOTFOUND) {
    if (millis() - lastNoMatchMs > 800) Serial.println("NO MATCH: finger not enrolled");
    lastNoMatchMs = millis();
    finger.LEDcontrol(FINGERPRINT_LED_FLASHING, 25, FINGERPRINT_LED_RED, 2);
  } else {
    Serial.printf("Search error %d\n", r);
  }
  while (finger.getImage() != FINGERPRINT_NOFINGER) delay(50);   // wait for lift
  finger.LEDcontrol(FINGERPRINT_LED_OFF, 0, FINGERPRINT_LED_BLUE);
}

// ---------- commands ----------
void handleSerial() {
  static char buf[32];
  static size_t n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') { if (n < sizeof(buf) - 1) buf[n++] = c; continue; }
    buf[n] = '\0';
    n = 0;

    char cmd[12] = "", arg[12] = "";
    sscanf(buf, "%11s %11s", cmd, arg);
    int id = atoi(arg);

    if (!strcmp(cmd, "enroll") && id >= 1 && id <= 200) enroll(id);
    else if (!strcmp(cmd, "delete") && id >= 1) {
      Serial.println(finger.deleteModel(id) == FINGERPRINT_OK ? "Deleted" : "Delete failed");
    }
    else if (!strcmp(cmd, "count")) printCount();
    else if (!strcmp(cmd, "info"))  printInfo();
    else if (!strcmp(cmd, "led"))   ledTest();
    else if (!strcmp(cmd, "match")) {
      matchMode = !matchMode;
      Serial.printf("Match mode %s\n", matchMode ? "ON" : "OFF");
    }
    else if (!strcmp(cmd, "empty") && !strcmp(arg, "yes")) {
      Serial.println(finger.emptyDatabase() == FINGERPRINT_OK ? "All fingers deleted" : "Empty failed");
    }
    else Serial.println("Commands: enroll N | delete N | count | info | led | match | empty yes");
  }
}

// ---------- setup / loop ----------
void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\n=== R503 fingerprint test ===");

  pinMode(PIN_FP_WAKE, INPUT);

  if (!findSensor()) {
    Serial.println("\nR503 NOT FOUND. Check:");
    Serial.println("  - Red AND white to 3V3, black to GND");
    Serial.println("  - Green -> GPIO17, yellow -> GPIO18");
    Serial.println("  - Ring LED should flash briefly at power-up; if not, it has no power");
    while (true) delay(1000);
  }

  printInfo();
  ledTest();
  Serial.println("\nMATCH mode: place a finger. Type 'enroll 1' to save your first finger.");
}

void loop() {
  handleSerial();

  int w = digitalRead(PIN_FP_WAKE);
  if (w != lastWake) {
    if (lastWake != -1) Serial.printf("WAKE line: %s\n", w ? "HIGH" : "LOW");
    lastWake = w;
  }

  if (matchMode) checkMatch();
  delay(20);
}
