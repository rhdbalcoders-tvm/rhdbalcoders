/*
  RHDB - reader unit (ESP32-S3 DevKitC)
  PN532 NFC (I2C) + R503 fingerprint (UART1) + WS2812 LED bar + JSON link to CrowPanel display (UART2)

  Board settings (DevKitC, Tools menu):
    Board: ESP32S3 Dev Module | USB CDC On Boot: Enabled | Flash Size: 8MB
    Flash Mode: QIO 80MHz | PSRAM: Disabled (or QSPI) | Partition: 8M with spiffs

  Libraries: Adafruit PN532, Adafruit NeoPixel, Adafruit Fingerprint Sensor Library, ArduinoJson (v7)

  Wiring:
    PN532   VCC->3V3  GND->GND  SDA->GPIO9  SCL->GPIO8      (DIP: 1=ON, 2=OFF)
    LED bar VCC->3V3  GND->GND  DIN->GPIO14
    R503    Red->3V3  White->3V3  Black->GND
            Yellow (TXD)->GPIO18   Brown/Green (RXD)->GPIO17   Blue (WAKE, LOW on touch)->GPIO6
    Display DevKitC GPIO15 (TX)->CrowPanel IO18 (RX)
            DevKitC GPIO16 (RX)<-CrowPanel IO17 (TX)
            GND->GND   (each board powered by its own USB)
    Buzzer  + -> GPIO21, - -> GND   (active buzzer driven straight from the pin, no transistor)

  Link messages (one JSON object per line, 115200 baud):
    reader -> display  {"t":"screen","kind":"ok","step":3,"title":"...","l1":"...","l2":"..."}
                       {"t":"ping"}                    every 2 s
    display -> reader  {"t":"hello"}                   reader resends the current screen

  Demo flow:
    1. Tap health card     -> patient looked up
    2. Place finger        -> must match that patient's enrolled finger
    3. Verified            -> prescription dispensed and locked (green)
       Same card again     -> "Already dispensed" (amber)
       Wrong finger / unknown card / no finger -> red

  First-time setup (Serial Monitor, 115200, "Newline"):
    enroll 1     enroll a finger as ID 1 (follow prompts on screen)
    learn 1      link the next card you tap to patient slot 1 (uses finger ID 1)
    list         show patients, linked cards, enrolled finger count
    reset        unlock all prescriptions (also: press the BOOT button)
    delete 1     delete finger ID 1
    clear        forget all linked cards
    empty yes    delete ALL fingers stored in the sensor
*/

#include <Wire.h>
#include <Adafruit_PN532.h>
#include <Adafruit_NeoPixel.h>
#include <Adafruit_Fingerprint.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include "driver/gpio.h"

// ---------- pins ----------
#define PIN_SDA       9
#define PIN_SCL       8
#define PIN_LED       14
// Display link pins. Set to 1 ONLY if you soldered the UI socket to the DevKit's pins
// labelled "TX"/"RX" (GPIO43/44) instead of GPIO15/16. Then power/program through the
// "USB" port only, never the "UART" port, while the display is connected.
#define LINK_ON_TX_RX_PINS  0
#if LINK_ON_TX_RX_PINS
  #define PIN_LINK_TX   43    // DevKit "TX" -> CrowPanel IO18 (RX)
  #define PIN_LINK_RX   44    // DevKit "RX" <- CrowPanel IO17 (TX)
#else
  #define PIN_LINK_TX   15    // -> CrowPanel IO18 (RX)
  #define PIN_LINK_RX   16    // <- CrowPanel IO17 (TX)
#endif
#define PIN_FP_TX     17      // ESP TX -> R503 brown/green (RXD)
#define PIN_FP_RX     18      // ESP RX <- R503 yellow (TXD)
#define PIN_FP_WAKE   6       // R503 blue: LOW while a finger is on the sensor
#define USE_WAKE      1       // set 0 if the blue wire is not connected
#define PIN_BOOT      0
#define PIN_BUZZER    21

#define LED_COUNT     8
#define LED_BRIGHT    40
#define FINGER_TIMEOUT_MS  10000
#define RESULT_HOLD_MS     4500

Adafruit_PN532       nfc(-1, -1, &Wire);
Adafruit_NeoPixel    strip(LED_COUNT, PIN_LED, NEO_GRB + NEO_KHZ800);
HardwareSerial       FPSerial(1);
HardwareSerial       Link(2);
Adafruit_Fingerprint finger(&FPSerial);
Preferences          prefs;

// ---------- demo patients (sample data) ----------
struct Patient {
  const char *name;
  uint8_t     fingerId;
  const char *rx;
  uint8_t     uid[7];
  uint8_t     uidLen;
  bool        used;
};

Patient patients[] = {
  {"Lakshmi R.", 1, "Paracetamol 650 mg x 10",          {0}, 0, false},
  {"Arjun S.",   2, "Tramadol 50 mg x 10 (controlled)", {0}, 0, false},
  {"Meena K.",   3, "Metformin 500 mg x 30",            {0}, 0, false},
};
const int NUM_PATIENTS = sizeof(patients) / sizeof(patients[0]);

// ---------- state ----------
enum State { IDLE, WAIT_FINGER, RESULT, LEARN };
State    state      = IDLE;
uint32_t stateSince = 0;
int      curPatient = -1;
int      learnSlot  = -1;
bool     fpOK       = false;
char     lastScreen[256] = "";

// ---------- display link ----------
//   kind: ready, finger, ok, used, deny, error, info    step: 0-3
void sendScreen(const char *kind, int step, const char *title, const char *l1, const char *l2) {
  JsonDocument doc;
  doc["t"]     = "screen";
  doc["kind"]  = kind;
  doc["step"]  = step;
  doc["title"] = title;
  doc["l1"]    = l1;
  doc["l2"]    = l2;
  serializeJson(doc, lastScreen, sizeof(lastScreen));
  Link.print(lastScreen);
  Link.print('\n');
  Serial.printf("[screen] %s | %s | %s\n", title, l1, l2);
}

void handleLink() {
  static char buf[96];
  static size_t n = 0;
  while (Link.available()) {
    char c = Link.read();
    if (c == '\r') continue;
    if (c == '\n') {
      buf[n] = '\0';
      JsonDocument in;
      if (!deserializeJson(in, buf) && !strcmp(in["t"] | "", "hello") && lastScreen[0]) {
        Link.print(lastScreen);                        // display (re)started: resend current screen
        Link.print('\n');
      }
      n = 0;
    } else if (n < sizeof(buf) - 1) buf[n++] = c;
  }
}

// ---------- LED bar ----------
void fill(uint32_t c) {
  for (int i = 0; i < LED_COUNT; i++) strip.setPixelColor(i, c);
  strip.show();
}

void wipe(uint32_t c) {
  for (int i = 0; i < LED_COUNT; i++) { strip.setPixelColor(i, c); strip.show(); delay(35); }
}

void blink(uint32_t c, int times) {
  for (int i = 0; i < times; i++) { fill(c); delay(150); fill(0); delay(100); }
}

void breathe(uint8_t r, uint8_t g, uint8_t b, uint16_t periodMs) {
  uint32_t t = millis() % periodMs, half = periodMs / 2;
  float k = (t < half) ? (float)t / half : (float)(periodMs - t) / half;
  k = 0.08f + 0.92f * k;
  fill(strip.Color(r * k, g * k, b * k));
}

void rainbowTest() {
  for (int j = 0; j < 256; j += 4) {
    for (int i = 0; i < LED_COUNT; i++)
      strip.setPixelColor(i, strip.gamma32(strip.ColorHSV(i * 65536L / LED_COUNT + j * 256)));
    strip.show();
    delay(8);
  }
  fill(0);
}

// ---------- buzzer ----------
void beep(uint16_t onMs, uint16_t offMs = 0, uint8_t times = 1) {
  for (uint8_t i = 0; i < times; i++) {
    digitalWrite(PIN_BUZZER, HIGH); delay(onMs);
    digitalWrite(PIN_BUZZER, LOW);  if (offMs) delay(offMs);
  }
}

// ---------- fingerprint ring LED ----------
void fpLed(uint8_t mode, uint8_t colour) {
  if (fpOK) finger.LEDcontrol(mode, 100, colour, 0);
}

// ---------- helpers ----------
void uidToStr(const uint8_t *uid, uint8_t len, char *out, size_t outLen) {
  out[0] = '\0';
  for (uint8_t i = 0; i < len; i++) {
    char b[4];
    snprintf(b, sizeof(b), i ? ":%02X" : "%02X", uid[i]);
    strncat(out, b, outLen - strlen(out) - 1);
  }
}

int findPatient(const uint8_t *uid, uint8_t len) {
  for (int i = 0; i < NUM_PATIENTS; i++)
    if (patients[i].uidLen == len && memcmp(patients[i].uid, uid, len) == 0) return i;
  return -1;
}

void loadCards() {
  prefs.begin("rhdb", true);
  for (int i = 0; i < NUM_PATIENTS; i++) {
    char k[8];
    snprintf(k, sizeof(k), "len%d", i);
    patients[i].uidLen = prefs.getUChar(k, 0);
    snprintf(k, sizeof(k), "uid%d", i);
    if (patients[i].uidLen) prefs.getBytes(k, patients[i].uid, 7);
  }
  prefs.end();
}

void saveCard(int i) {
  prefs.begin("rhdb", false);
  char k[8];
  snprintf(k, sizeof(k), "len%d", i);
  prefs.putUChar(k, patients[i].uidLen);
  snprintf(k, sizeof(k), "uid%d", i);
  prefs.putBytes(k, patients[i].uid, 7);
  prefs.end();
}

void resetUsed() {
  for (int i = 0; i < NUM_PATIENTS; i++) patients[i].used = false;
  Serial.println("All prescriptions unlocked");
  blink(strip.Color(0, 80, 255), 2);
}

void setState(State s) { state = s; stateSince = millis(); }

void goIdle() {
  setState(IDLE);
  curPatient = -1;
  fpLed(FINGERPRINT_LED_OFF, FINGERPRINT_LED_BLUE);
  sendScreen("ready", 1, "Tap health card", "Hold the card on the reader", "");
}

// ---------- flow ----------
void finishPatient(int idx) {
  Patient &p = patients[idx];
  if (p.used) {
    sendScreen("used", 3, "Already dispensed", p.name, "This prescription was filled earlier");
    fpLed(FINGERPRINT_LED_FLASHING, FINGERPRINT_LED_RED);
    beep(800);                                  // long beep = refused
    blink(strip.Color(255, 140, 0), 3);
  } else {
    p.used = true;
    sendScreen("ok", 3, "Verified - dispense", p.name, p.rx);
    fpLed(FINGERPRINT_LED_ON, FINGERPRINT_LED_BLUE);
    beep(120);                                  // short beep = verified
    wipe(strip.Color(0, 255, 0));
  }
  setState(RESULT);
}

void deny(int step, const char *title, const char *l1, const char *l2) {
  sendScreen("deny", step, title, l1, l2);
  fpLed(FINGERPRINT_LED_FLASHING, FINGERPRINT_LED_RED);
  beep(150, 120, 2);                            // two beeps = refused / error
  blink(strip.Color(255, 0, 0), 3);
  setState(RESULT);
}

void onCard(const uint8_t *uid, uint8_t len) {
  char uidStr[24];
  uidToStr(uid, len, uidStr, sizeof(uidStr));
  Serial.printf("Card %s\n", uidStr);

  if (state == LEARN) {
    Patient &p = patients[learnSlot];
    memset(p.uid, 0, 7);
    memcpy(p.uid, uid, len);
    p.uidLen = len;
    saveCard(learnSlot);
    char l2[40];
    snprintf(l2, sizeof(l2), "Card %s", uidStr);
    sendScreen("ok", 0, "Card linked", p.name, l2);
    wipe(strip.Color(0, 80, 255));
    learnSlot = -1;
    setState(RESULT);
    return;
  }

  int idx = findPatient(uid, len);
  if (idx < 0) { deny(1, "Card not registered", uidStr, "Link it with 'learn' first"); return; }

  curPatient = idx;
  if (!fpOK) { finishPatient(idx); return; }          // no sensor: card-only demo

  char title[40];
  snprintf(title, sizeof(title), "Hello, %s", patients[idx].name);
  sendScreen("finger", 2, title, "Place your finger on the sensor", "");
  fpLed(FINGERPRINT_LED_BREATHING, FINGERPRINT_LED_BLUE);      // blue = place finger
  setState(WAIT_FINGER);
}

void checkFinger() {
  uint8_t r = finger.getImage();
  if (r != FINGERPRINT_OK) return;                    // no finger yet
  if (finger.image2Tz() != FINGERPRINT_OK) return;    // poor image, try again

  r = finger.fingerSearch();
  if (r == FINGERPRINT_OK && finger.fingerID == patients[curPatient].fingerId) {
    Serial.printf("Finger match ID %d (confidence %d)\n", finger.fingerID, finger.confidence);
    finishPatient(curPatient);
  } else {
    Serial.printf("Finger mismatch (result %d, ID %d)\n", r, finger.fingerID);
    deny(2, "Fingerprint mismatch", "Card and finger do not match", "");
  }
}

// ---------- enrolment ----------
bool captureTo(uint8_t slot) {
  uint32_t t0 = millis();
  while (millis() - t0 < 15000) {
    if (finger.getImage() == FINGERPRINT_OK && finger.image2Tz(slot) == FINGERPRINT_OK) return true;
    delay(50);
  }
  return false;
}

void enrollFinger(uint8_t id) {
  if (!fpOK) { Serial.println("Fingerprint sensor not found"); return; }
  char title[32];
  snprintf(title, sizeof(title), "Enrolling finger %d", id);

  sendScreen("info", 0, title, "Place finger on the sensor", "Scan 1 of 2");
  fpLed(FINGERPRINT_LED_BREATHING, FINGERPRINT_LED_BLUE);
  if (!captureTo(1)) { deny(0, "Enrolment failed", "No finger detected", ""); return; }

  sendScreen("info", 0, title, "Lift your finger", "");
  fpLed(FINGERPRINT_LED_ON, FINGERPRINT_LED_PURPLE);
  while (finger.getImage() != FINGERPRINT_NOFINGER) delay(50);

  sendScreen("info", 0, title, "Place the same finger again", "Scan 2 of 2");
  fpLed(FINGERPRINT_LED_BREATHING, FINGERPRINT_LED_BLUE);
  if (!captureTo(2)) { deny(0, "Enrolment failed", "No finger detected", ""); return; }

  if (finger.createModel() != FINGERPRINT_OK) { deny(0, "Enrolment failed", "The two scans did not match", "Try again"); return; }
  if (finger.storeModel(id) != FINGERPRINT_OK) { deny(0, "Enrolment failed", "Could not save to sensor", ""); return; }

  char l1[32];
  snprintf(l1, sizeof(l1), "Saved as finger ID %d", id);
  sendScreen("ok", 0, "Finger enrolled", l1, "");
  fpLed(FINGERPRINT_LED_ON, FINGERPRINT_LED_BLUE);
  wipe(strip.Color(0, 255, 0));
  setState(RESULT);
}

// ---------- serial commands ----------
void listAll() {
  Serial.println("\n--- Patients ---");
  for (int i = 0; i < NUM_PATIENTS; i++) {
    char u[24] = "(no card)";
    if (patients[i].uidLen) uidToStr(patients[i].uid, patients[i].uidLen, u, sizeof(u));
    Serial.printf("%d: %-12s finger ID %d  card %-14s %s\n", i + 1, patients[i].name,
                  patients[i].fingerId, u, patients[i].used ? "[DISPENSED]" : "");
  }
  if (fpOK && finger.getTemplateCount() == FINGERPRINT_OK)
    Serial.printf("Fingers enrolled on sensor: %d\n", finger.templateCount);
}

void handleSerial() {
  static char buf[32];
  static size_t n = 0;
  while (Serial.available()) {
    char c = Serial.read();
    if (c == '\r') continue;
    if (c != '\n') { if (n < sizeof(buf) - 1) buf[n++] = c; continue; }
    buf[n] = '\0';
    n = 0;

    char cmd[12] = "", argStr[12] = "";
    sscanf(buf, "%11s %11s", cmd, argStr);
    int arg = atoi(argStr);

    if (!strcmp(cmd, "enroll") && arg >= 1 && arg <= 200) enrollFinger(arg);
    else if (!strcmp(cmd, "learn") && arg >= 1 && arg <= NUM_PATIENTS) {
      learnSlot = arg - 1;
      sendScreen("info", 0, "Link a card", patients[learnSlot].name, "Tap the card on the reader now");
      setState(LEARN);
    }
    else if (!strcmp(cmd, "list"))  listAll();
    else if (!strcmp(cmd, "reset")) resetUsed();
    else if (!strcmp(cmd, "delete") && arg >= 1) {
      Serial.println(finger.deleteModel(arg) == FINGERPRINT_OK ? "Deleted" : "Delete failed");
    }
    else if (!strcmp(cmd, "clear")) {
      for (int i = 0; i < NUM_PATIENTS; i++) { patients[i].uidLen = 0; saveCard(i); }
      Serial.println("All card links cleared");
    }
    else if (!strcmp(cmd, "empty") && !strcmp(argStr, "yes")) {
      Serial.println(finger.emptyDatabase() == FINGERPRINT_OK ? "All fingers deleted from sensor" : "Empty failed");
    }
    else Serial.println("Commands: enroll N | learn N | list | reset | delete N | clear | empty yes");
  }
}

// ---------- setup ----------
void setup() {
  Serial.begin(115200);
  delay(1500);
  Serial.println("\nRHDB reader unit");

  pinMode(PIN_BOOT, INPUT_PULLUP);
  pinMode(PIN_FP_WAKE, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  gpio_set_drive_capability((gpio_num_t)PIN_BUZZER, GPIO_DRIVE_CAP_3);
  strip.begin();
  strip.setBrightness(LED_BRIGHT);
  rainbowTest();

  Link.begin(115200, SERIAL_8N1, PIN_LINK_RX, PIN_LINK_TX);

  // fingerprint sensor
  FPSerial.begin(57600, SERIAL_8N1, PIN_FP_RX, PIN_FP_TX);
  finger.begin(57600);
  delay(200);
  fpOK = finger.verifyPassword();
  if (fpOK) {
    finger.getTemplateCount();
    Serial.printf("R503 found, %d fingers enrolled\n", finger.templateCount);
    fpLed(FINGERPRINT_LED_GRADUAL_ON, FINGERPRINT_LED_BLUE);
  } else {
    Serial.println("R503 NOT FOUND - check yellow->GPIO18, brown/green->GPIO17, red+white->3V3. Running card-only.");
  }

  // NFC reader
  Wire.begin(PIN_SDA, PIN_SCL);
  Wire.setClock(100000);
  nfc.begin();
  uint32_t ver = 0;
  for (int i = 0; i < 5 && !ver; i++) { ver = nfc.getFirmwareVersion(); if (!ver) delay(300); }
  if (!ver) {
    Serial.println("PN532 NOT FOUND - check DIP switch (I2C), SDA->9, SCL->8, 3V3, GND");
    sendScreen("error", 0, "Reader error", "NFC reader not found", "Check wiring and DIP switch");
    fill(strip.Color(255, 0, 0));
    while (true) { handleLink(); delay(50); }
  }
  Serial.printf("PN532 found, firmware %d.%d\n", (ver >> 16) & 0xFF, (ver >> 8) & 0xFF);
  nfc.SAMConfig();

  loadCards();
  listAll();
  Serial.println("Type 'help' for commands");
  goIdle();
}

// ---------- loop ----------
void loop() {
  static uint32_t lastPing = 0;
  handleSerial();
  handleLink();

  if (millis() - lastPing > 2000) { Link.print("{\"t\":\"ping\"}\n"); lastPing = millis(); }

  if (digitalRead(PIN_BOOT) == LOW) {          // BOOT button = unlock all prescriptions
    resetUsed();
    while (digitalRead(PIN_BOOT) == LOW) delay(10);
  }

  uint8_t uid[7], len = 0;
  switch (state) {
    case IDLE:
    case LEARN:
      if (state == IDLE) breathe(0, 160, 130, 2400);
      else               breathe(0, 80, 255, 1200);
      if (nfc.readPassiveTargetID(PN532_MIFARE_ISO14443A, uid, &len, 100)) onCard(uid, len);
      break;

    case WAIT_FINGER:
      breathe(120, 0, 255, 1000);
      if (millis() - stateSince > FINGER_TIMEOUT_MS) deny(2, "No finger detected", "Tap the card again to retry", "");
      else if (!USE_WAKE || digitalRead(PIN_FP_WAKE) == LOW) checkFinger();   // only poll when touched
      break;

    case RESULT:
      if (millis() - stateSince > RESULT_HOLD_MS) { fill(0); goIdle(); }
      break;
  }
}
