/*
  Step: active buzzer - standalone test (ESP32-S3 DevKitC), no transistor

  Wiring:
    Buzzer +  (longer leg / red / marked "+")  -> GPIO21
    Buzzer -                                    -> GND
  The buzzer runs from the GPIO pin at 3.3 V. A 5 V active buzzer is quieter at 3.3 V,
  and some will not sound at all. Never connect the buzzer to the 5V pin without a transistor.

  Board settings: ESP32S3 Dev Module | USB CDC On Boot: Enabled | Flash Size: 8MB

  What it does: plays the three terminal sounds in a loop, 2 s apart.
    "verified"  one short beep   (120 ms)
    "refused"   one long beep    (800 ms)
    "error"     two short beeps
*/

#include "driver/gpio.h"

#define PIN_BUZZER 21

void beep(uint16_t onMs, uint16_t offMs = 0, uint8_t times = 1) {
  for (uint8_t i = 0; i < times; i++) {
    digitalWrite(PIN_BUZZER, HIGH);
    delay(onMs);
    digitalWrite(PIN_BUZZER, LOW);
    if (offMs) delay(offMs);
  }
}

void setup() {
  Serial.begin(115200);
  delay(1500);
  pinMode(PIN_BUZZER, OUTPUT);
  digitalWrite(PIN_BUZZER, LOW);
  // strongest pin drive (about 40 mA max) so the buzzer gets as much current as the pin allows
  gpio_set_drive_capability((gpio_num_t)PIN_BUZZER, GPIO_DRIVE_CAP_3);
  Serial.println("\n=== Buzzer test (GPIO21) ===");
}

void loop() {
  Serial.println("verified: short beep");
  beep(120);
  delay(2000);

  Serial.println("refused: long beep");
  beep(800);
  delay(2000);

  Serial.println("error: two short beeps");
  beep(150, 120, 2);
  delay(3000);
}
