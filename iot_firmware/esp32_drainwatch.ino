/* DrainWatch ESP32 — measured ultrasonic telemetry only. Remote relay disabled by default. */
#include <WiFi.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <math.h>

// Replace placeholders locally; never commit deployed credentials.
const char* WIFI_SSID = "YOUR_WIFI_SSID";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* MQTT_BROKER = "192.168.1.100";
const int MQTT_PORT = 1883;
const char* MQTT_USER = "";
const char* MQTT_PASS = "";
const char* SENSOR_ID = "S-01";
const char* SENSOR_LOCATION = "Configure installation site";
const bool ENABLE_MQTT = false;  // USB Serial is independent; opt in only for a configured broker.
const bool ENABLE_REMOTE_PUMP = false;
const unsigned long PUMP_MAX_RUN_MS = 15000;

String TOPIC_TELEMETRY = String("drainwatch/sensor/") + SENSOR_ID + "/telemetry";
String TOPIC_COMMAND = String("drainwatch/sensor/") + SENSOR_ID + "/pump";
#define PIN_TRIG 5
#define PIN_ECHO 18
#define PIN_RELAY_PUMP 23
#define PIN_STATUS_LED 2
// Site-specific calibration from sensor position to channel bottom.
const bool CALIBRATION_CONFIRMED = false; // Set true only after measuring installed sensor-to-bottom distance.
const float TOTAL_DRAIN_DEPTH_CM = 120.0; // Example value: replace with measurement.
const unsigned long TELEMETRY_INTERVAL_MS = 2000;
unsigned long lastTelemetryTime = 0, lastReconnect = 0, pumpStarted = 0;
bool pumpOn = false;
WiFiClient espClient;
PubSubClient mqttClient(espClient);

void pumpOff() {
  digitalWrite(PIN_RELAY_PUMP, HIGH);
  pumpOn = false;
}

float readUltrasonicDistance() {
  float readings[5];
  int valid = 0;
  for (int i = 0; i < 5; i++) {
    digitalWrite(PIN_TRIG, LOW);
    delayMicroseconds(2);
    digitalWrite(PIN_TRIG, HIGH);
    delayMicroseconds(10);
    digitalWrite(PIN_TRIG, LOW);
    unsigned long duration = pulseIn(PIN_ECHO, HIGH, 30000);
    if (duration > 0) {
      float distance = duration * 0.0343 / 2.0;
      if (distance >= 2.0 && distance <= TOTAL_DRAIN_DEPTH_CM + 2.0) {
        readings[valid++] = min(distance, TOTAL_DRAIN_DEPTH_CM);
      }
    }
    delay(20);
  }
  // A missing echo is not zero water. Require a majority of valid samples.
  if (valid < 3) return NAN;
  for (int i = 0; i < valid - 1; i++) {
    for (int j = i + 1; j < valid; j++) {
      if (readings[i] > readings[j]) {
        float temp = readings[i]; readings[i] = readings[j]; readings[j] = temp;
      }
    }
  }
  return readings[valid / 2];
}

bool pumpConfigured() {
  return ENABLE_MQTT && ENABLE_REMOTE_PUMP && strlen(MQTT_USER) > 0 && strlen(MQTT_PASS) > 0;
}

void onMqttMessage(char* topic, byte* payload, unsigned int length) {
  if (!pumpConfigured() || strcmp(topic, TOPIC_COMMAND.c_str()) != 0 || length > 200) return;
  StaticJsonDocument<200> doc;
  if (deserializeJson(doc, payload, length)) return;
  const char* state = doc["state"] | "";
  if (strcmp(state, "OFF") == 0) pumpOff();
  else if (strcmp(state, "ON") == 0 && !pumpOn) {
    // Explicit operator command, never driven from unvalidated risk data.
    digitalWrite(PIN_RELAY_PUMP, LOW);
    pumpOn = true;
    pumpStarted = millis();
  }
}

void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);
  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_RELAY_PUMP, OUTPUT);
  pinMode(PIN_STATUS_LED, OUTPUT);
  pumpOff();
  digitalWrite(PIN_STATUS_LED, LOW);
  if (ENABLE_MQTT) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    mqttClient.setServer(MQTT_BROKER, MQTT_PORT);
    mqttClient.setCallback(onMqttMessage);
    mqttClient.setSocketTimeout(2);
    mqttClient.setBufferSize(512);
  }
  Serial.println("[DrainWatch] USB serial ready: 115200 baud; newline JSON follows valid calibrated measurements");
}

void loop() {
  unsigned long now = millis();
  if (pumpOn && (now - pumpStarted >= PUMP_MAX_RUN_MS || WiFi.status() != WL_CONNECTED || !mqttClient.connected())) pumpOff();
  // Wi-Fi or MQTT outages must never prevent USB serial observations.
  if (ENABLE_MQTT && WiFi.status() == WL_CONNECTED) {
    if (!mqttClient.connected() && now - lastReconnect >= 4000) {
      lastReconnect = now;
      String clientId = "ESP32_DrainWatch_" + String(SENSOR_ID);
      bool connected = strlen(MQTT_USER) > 0 ? mqttClient.connect(clientId.c_str(), MQTT_USER, MQTT_PASS) : mqttClient.connect(clientId.c_str());
      if (connected && pumpConfigured()) mqttClient.subscribe(TOPIC_COMMAND.c_str());
    }
    if (mqttClient.connected()) mqttClient.loop();
  }
  digitalWrite(PIN_STATUS_LED, ENABLE_MQTT && mqttClient.connected() ? HIGH : LOW);
  if (now - lastTelemetryTime < TELEMETRY_INTERVAL_MS) return;
  lastTelemetryTime = now;
  if (!CALIBRATION_CONFIRMED || TOTAL_DRAIN_DEPTH_CM <= 2.0) {
    Serial.println("[CALIBRATION REQUIRED] Measure and set TOTAL_DRAIN_DEPTH_CM before telemetry");
    return;
  }
  float distanceCm = readUltrasonicDistance();
  if (isnan(distanceCm)) {
    Serial.println("[SENSOR ERROR] Echo invalid, no water-level observation published");
    return;
  }
  float waterLevelCm = TOTAL_DRAIN_DEPTH_CM - distanceCm;
  StaticJsonDocument<384> doc;
  doc["sensor_id"] = SENSOR_ID;
  doc["location"] = SENSOR_LOCATION;
  doc["source"] = "live";
  doc["distance_cm"] = round(distanceCm * 10) / 10.0;
  doc["water_level_cm"] = round(waterLevelCm * 10) / 10.0;
  doc["max_capacity_cm"] = TOTAL_DRAIN_DEPTH_CM;
  // No flow, pH, temperature, turbidity or synced timestamp: these are unavailable, not preset constants.
  // The backend records server receipt time and derives the example alert band.
  char jsonBuffer[512];
  size_t length = serializeJson(doc, jsonBuffer);
  if (!length || length >= sizeof(jsonBuffer)) { Serial.println("[SERIAL ERROR] Payload too large"); return; }
  Serial.println(jsonBuffer); // newline-delimited JSON, works without Wi-Fi or MQTT.
  if (ENABLE_MQTT && mqttClient.connected() && !mqttClient.publish(TOPIC_TELEMETRY.c_str(), jsonBuffer)) {
    Serial.println("[MQTT ERROR] Measurement not sent");
  }
}
