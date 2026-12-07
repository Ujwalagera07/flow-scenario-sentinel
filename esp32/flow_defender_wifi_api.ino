/*
 * Flow Defender - Low-cost IoT early warning for storm-water drain blockage
 * Board : 30-pin ESP32 DevKit (Arduino core 2.x or 3.x)
 * Sensors: HC-SR04, rain module (analog), float / water-contact switch
 * Output : buzzer, 3 LEDs, local web page, ThingSpeak, Flow Defender Backend API
 *
 * Rate of rise:  R = (L2 - L1) / (t2 - t1)   [cm per minute]
 * This is a local early-warning prototype, not a certified disaster system.
 */
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <WebServer.h>
#include <HTTPClient.h>

// ---------------- USER SETTINGS ----------------
const char* WIFI_SSID   = "YOUR_WIFI";
const char* WIFI_PASS   = "YOUR_PASSWORD";
const char* TS_API_KEY  = "";            // ThingSpeak Write API key ("" = disabled)
const char* DEVICE_ID   = "FLOW-ESP32-01";
const char* LOCATION    = "Location 2";
const char* AP_SSID     = "FlowDefender";   // own hotspot if Wi-Fi is not found
const char* AP_PASS     = "flood1234";      // at least 8 characters

// Backend API endpoint:
// For local laptop testing over Wi-Fi, replace 192.168.1.100 with your laptop's IPv4 address (never use localhost).
// For Vercel production, set: "https://flow-scenario-sentinel.vercel.app/api/readings"
const char* BACKEND_URL = "http://192.168.1.100:3000/api/readings";

// Geometry for a 10 cm PVC pipe, sensor on top looking down (cm)
const bool  AUTO_CALIBRATE   = true;     // measures the EMPTY pipe at start-up
const float SENSOR_HEIGHT_CM = 10.0;     // fallback if auto-calibration fails
const float MIN_SENSE_CM     = 3.5;      // keep water this far below the sensor
const float ALERT_CM         = 3.0;      // "high" level  (30 % of pipe)
const float FLOOD_CM         = 6.0;      // flood level   (60 % of pipe)

// Rate thresholds (cm per minute)
const float RATE_RAPID   = 1.5;          // rapid rise
const float RATE_FALLING = -0.3;         // below this = draining normally

// Rain thresholds (0-100 %)
const int RAIN_LIGHT = 10;
const int RAIN_HEAVY = 40;

// Timing
const unsigned long SAMPLE_MS        = 2000;     // one reading every 2 s
const int           WINDOW_SAMPLES   = 10;       // 10 x 2 s = 20 s window for R
const unsigned long PERSIST_MS       = 60000UL;  // high level this long = blockage
const unsigned long FROZEN_MS        = 300000UL; // identical readings for 5 min = sensor fault
const unsigned long CLOUD_MS         = 20000UL;  // ThingSpeak upload interval
const unsigned long BACKEND_MS       = 2000UL;   // Backend HTTP POST interval (matches SAMPLE_MS)
const unsigned long WIFI_RETRY_MS    = 15000UL;  // Automatic Wi-Fi reconnect interval

// ---------------- PINS ----------------
const int PIN_TRIG   = 5;
const int PIN_ECHO   = 18;   // via 1k/2k divider (5 V -> 3.3 V)
const int PIN_RAIN   = 34;   // analog, input only
const int PIN_FLOAT  = 27;   // to GND when water reaches it (INPUT_PULLUP)
const int PIN_BUZZER = 25;
const int PIN_LED_G  = 26;
const int PIN_LED_Y  = 33;
const int PIN_LED_R  = 32;

// ---------------- STATE ----------------
enum State { NORMAL, RAIN_ACTIVE, POSSIBLE_BLOCKAGE, FLOOD_WARNING, SENSOR_FAULT };
const char* STATE_TXT[] = { "NORMAL", "RAIN ACTIVE", "POSSIBLE BLOCKAGE",
                            "FLOOD WARNING", "SENSOR FAULT" };

WebServer server(80);

float levelBuf[WINDOW_SAMPLES];
unsigned long timeBuf[WINDOW_SAMPLES];
int bufCount = 0, bufHead = 0;

float depthCm = 0, rateCmMin = 0, lastDist = -1;
float sensorHeight = SENSOR_HEIGHT_CM, floodLevel = FLOOD_CM;
bool floodLatched = false;
int rainPct = 0;
bool floatWet = false;
State state = NORMAL;
int badReadings = 0;
unsigned long lastSample = 0, lastCloud = 0, lastBackend = 0, lastWifiRetry = 0;
unsigned long highSince = 0, sameSince = 0;
bool apFallbackActive = false;

// ---------------- SENSORS ----------------
float readDistanceOnce() {
  digitalWrite(PIN_TRIG, LOW);  delayMicroseconds(2);
  digitalWrite(PIN_TRIG, HIGH); delayMicroseconds(10);
  digitalWrite(PIN_TRIG, LOW);
  unsigned long d = pulseIn(PIN_ECHO, HIGH, 30000UL);   // 30 ms timeout
  if (d == 0) return -1;
  return d * 0.0343f / 2.0f;                            // cm
}

// median of 5 readings rejects spikes
float readDistance() {
  float v[5]; int n = 0;
  for (int i = 0; i < 5; i++) {
    float d = readDistanceOnce();
    if (d > 0) v[n++] = d;
    delay(30);
  }
  if (n < 3) return -1;
  for (int i = 0; i < n - 1; i++)
    for (int j = i + 1; j < n; j++)
      if (v[j] < v[i]) { float t = v[i]; v[i] = v[j]; v[j] = t; }
  return v[n / 2];
}

int readRainPercent() {
  long sum = 0;
  for (int i = 0; i < 8; i++) sum += analogRead(PIN_RAIN);
  int raw = sum / 8;                                    // 4095 = dry, ~0 = wet
  return constrain(map(raw, 4095, 0, 0, 100), 0, 100);
}

// ---------------- RATE OF RISE ----------------
void pushLevel(float level, unsigned long t) {
  levelBuf[bufHead] = level; timeBuf[bufHead] = t;
  bufHead = (bufHead + 1) % WINDOW_SAMPLES;
  if (bufCount < WINDOW_SAMPLES) bufCount++;
}

float computeRate() {                                   // R = (L2-L1)/(t2-t1)
  if (bufCount < WINDOW_SAMPLES) return 0;
  int oldest = bufHead;                                 // next slot = oldest sample
  int newest = (bufHead + WINDOW_SAMPLES - 1) % WINDOW_SAMPLES;
  float dt_min = (timeBuf[newest] - timeBuf[oldest]) / 60000.0f;
  if (dt_min <= 0) return 0;
  return (levelBuf[newest] - levelBuf[oldest]) / dt_min;
}

// ---------------- CALIBRATION ----------------
void calibrateEmptyPipe() {
  sensorHeight = SENSOR_HEIGHT_CM;
  if (AUTO_CALIBRATE) {
    float sum = 0; int n = 0;
    for (int i = 0; i < 10; i++) {
      float d = readDistance();
      if (d > 2.0 && d < 40.0) { sum += d; n++; }
      delay(100);
    }
    float avg = n ? sum / n : 0;
    if (n >= 6 && avg >= 6.0 && avg <= 20.0) sensorHeight = avg;
    else Serial.println("Calibration failed (pipe not empty or sensor blocked) - using default height");
  }
  floodLevel = fminf(FLOOD_CM, sensorHeight - MIN_SENSE_CM);
  Serial.printf("Empty pipe distance %.1f cm | alert at %.1f cm | flood at %.1f cm depth\n",
                sensorHeight, ALERT_CM, floodLevel);
}

// ---------------- CLASSIFIER ----------------
State classify(bool sensorOk) {
  unsigned long now = millis();

  if (!sensorOk) return SENSOR_FAULT;
  if (now - sameSince > FROZEN_MS) return SENSOR_FAULT;     // reading never changes
  if (depthCm < -1 || depthCm > sensorHeight + 2) return SENSOR_FAULT;

  if (depthCm >= floodLevel || floatWet) floodLatched = true;
  else if (depthCm < floodLevel - 0.7) floodLatched = false;   // hysteresis
  if (floodLatched) return FLOOD_WARNING;

  bool raining = rainPct >= RAIN_LIGHT;
  bool heavy   = rainPct >= RAIN_HEAVY;

  // 1) rapid rise with little/no rain
  if (rateCmMin >= RATE_RAPID && !heavy) return POSSIBLE_BLOCKAGE;

  // 2) level stays high and is not falling
  if (depthCm >= ALERT_CM) {
    if (highSince == 0) highSince = now;
    bool notFalling = rateCmMin > RATE_FALLING;
    if (now - highSince >= PERSIST_MS && notFalling && !heavy) return POSSIBLE_BLOCKAGE;
  } else {
    highSince = 0;
  }

  if (raining && rateCmMin > 0.2) return RAIN_ACTIVE;
  if (raining) return RAIN_ACTIVE;
  return NORMAL;
}

// ---------------- OUTPUTS ----------------
void updateOutputs() {
  bool blink = (millis() / 500) % 2;
  bool fast  = (millis() / 150) % 2;
  digitalWrite(PIN_LED_G, state == NORMAL);
  digitalWrite(PIN_LED_Y, state == RAIN_ACTIVE || state == POSSIBLE_BLOCKAGE ? blink : LOW);
  digitalWrite(PIN_LED_R, state == FLOOD_WARNING ? fast :
                          (state == SENSOR_FAULT ? blink : LOW));

  bool buz = false;
  if (state == POSSIBLE_BLOCKAGE) buz = ((millis() / 1000) % 2);        // slow beep
  if (state == FLOOD_WARNING)     buz = fast;                           // fast beep
  digitalWrite(PIN_BUZZER, buz);
}

// ---------------- NETWORK ----------------
String message() {
  switch (state) {
    case POSSIBLE_BLOCKAGE: return String("Possible drain blockage: water level rising rapidly at ") + LOCATION + ". Inspect the drain inlet.";
    case FLOOD_WARNING:     return String("Flood warning at ") + LOCATION + ": water level dangerous.";
    case SENSOR_FAULT:      return String("Sensor fault at ") + LOCATION + ". Check the device.";
    case RAIN_ACTIVE:       return "Rain detected. Drain level being monitored.";
    default:                return "Normal.";
  }
}

String json() {
  String s = "{";
  s += "\"deviceId\":\"" + String(DEVICE_ID) + "\",";
  s += "\"location\":\"" + String(LOCATION) + "\",";
  s += "\"state\":\"" + String(STATE_TXT[state]) + "\",";
  s += "\"depth_cm\":" + String(depthCm, 1) + ",";
  s += "\"rate_cm_min\":" + String(rateCmMin, 2) + ",";
  s += "\"rain_pct\":" + String(rainPct) + ",";
  s += "\"float\":" + String(floatWet ? "true" : "false") + ",";
  s += "\"sensor_height_cm\":" + String(sensorHeight, 1) + ",";
  s += "\"timestamp\":" + String(millis()) + ",";
  s += "\"message\":\"" + message() + "\"}";
  return s;
}

void handleRoot() {
  String col = state == NORMAL ? "#2e7d32" : state == FLOOD_WARNING ? "#c62828" : "#ef6c00";
  String h = "<!DOCTYPE html><html><head><meta charset='utf-8'>"
             "<meta name='viewport' content='width=device-width,initial-scale=1'>"
             "<meta http-equiv='refresh' content='3'><title>Flow Defender</title></head>"
             "<body style='font-family:sans-serif;max-width:420px;margin:20px auto;padding:0 12px'>"
             "<h2>Flow Defender</h2><p>" + String(LOCATION) + " (" + String(DEVICE_ID) + ")</p>"
             "<div style='background:" + col + ";color:#fff;padding:16px;border-radius:8px;font-size:22px'>" +
             STATE_TXT[state] + "</div>"
             "<p>Water depth: <b>" + String(depthCm, 1) + " cm</b><br>"
             "Rate of rise: <b>" + String(rateCmMin, 2) + " cm/min</b><br>"
             "Rain: <b>" + String(rainPct) + " %</b><br>"
             "Float switch: <b>" + (floatWet ? "WET" : "dry") + "</b></p>"
             "<p>" + message() + "</p>"
             "<p style='font-size:12px;color:#666'>Local early-warning prototype, not a certified system.</p>"
             "</body></html>";
  server.send(200, "text/html", h);
}

void uploadThingSpeak() {
  if (strlen(TS_API_KEY) == 0 || WiFi.status() != WL_CONNECTED) return;
  HTTPClient http;
  String url = String("http://api.thingspeak.com/update?api_key=") + TS_API_KEY +
               "&field1=" + String(depthCm, 1) + "&field2=" + String(rateCmMin, 2) +
               "&field3=" + String(rainPct) + "&field4=" + String((int)state);
  http.begin(url);
  http.GET();
  http.end();
}

void uploadToBackend() {
  if (strlen(BACKEND_URL) == 0 || WiFi.status() != WL_CONNECTED) return;

  HTTPClient http;
  http.setTimeout(4000);

  bool started = false;
  if (strncmp(BACKEND_URL, "https://", 8) == 0) {
    WiFiClientSecure secureClient;
    secureClient.setInsecure();
    started = http.begin(secureClient, BACKEND_URL);
    if (started) {
      http.addHeader("Content-Type", "application/json");
      int httpCode = http.POST(json());
      if (httpCode > 0) {
        Serial.printf("[Backend] HTTP %d\n", httpCode);
      } else {
        Serial.printf("[Backend] POST failed: %s\n", http.errorToString(httpCode).c_str());
      }
      http.end();
    } else {
      Serial.println("[Backend] Failed to initialize HTTPS connection");
    }
    return;
  }

  started = http.begin(BACKEND_URL);
  if (!started) {
    Serial.println("[Backend] Failed to initialize HTTP connection");
    return;
  }

  http.addHeader("Content-Type", "application/json");
  int httpCode = http.POST(json());
  if (httpCode > 0) {
    Serial.printf("[Backend] HTTP %d\n", httpCode);
  } else {
    Serial.printf("[Backend] POST failed: %s\n", http.errorToString(httpCode).c_str());
  }
  http.end();
}

void connectWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  unsigned long t = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - t < 15000) { delay(300); Serial.print("."); }
  if (WiFi.status() == WL_CONNECTED) {
    apFallbackActive = false;
    Serial.print("\nWiFi connected. ESP32 IP: "); Serial.println(WiFi.localIP());
  } else {
    apFallbackActive = true;
    Serial.println("\nWiFi not found - starting own hotspot + STA retry");
    WiFi.mode(WIFI_AP_STA);
    WiFi.softAP(AP_SSID, AP_PASS);
    WiFi.begin(WIFI_SSID, WIFI_PASS);
    Serial.print("Connect phone to Wi-Fi '"); Serial.print(AP_SSID);
    Serial.print("' and open http://"); Serial.println(WiFi.softAPIP());
  }
}

void ensureWiFi() {
  if (WiFi.status() == WL_CONNECTED) return;
  unsigned long now = millis();
  if (now - lastWifiRetry < WIFI_RETRY_MS) return;
  lastWifiRetry = now;
  Serial.println("[WiFi] Disconnected; attempting reconnect...");
  WiFi.disconnect(false);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
}

// ---------------- SETUP / LOOP ----------------
void setup() {
  Serial.begin(115200);
  pinMode(PIN_TRIG, OUTPUT);  pinMode(PIN_ECHO, INPUT);
  pinMode(PIN_FLOAT, INPUT_PULLUP);
  pinMode(PIN_BUZZER, OUTPUT);
  pinMode(PIN_LED_G, OUTPUT); pinMode(PIN_LED_Y, OUTPUT); pinMode(PIN_LED_R, OUTPUT);
  analogReadResolution(12);

  // power-on self test
  digitalWrite(PIN_LED_G, HIGH); digitalWrite(PIN_LED_Y, HIGH); digitalWrite(PIN_LED_R, HIGH);
  digitalWrite(PIN_BUZZER, HIGH); delay(300); digitalWrite(PIN_BUZZER, LOW);
  delay(500);

  Serial.println("\nFlow Defender starting...");
  calibrateEmptyPipe();
  connectWiFi();
  server.on("/", handleRoot);
  server.on("/api", []() {
    server.sendHeader("Access-Control-Allow-Origin", "*");
    server.send(200, "application/json", json());
  });
  server.begin();
  sameSince = millis();
}

void loop() {
  server.handleClient();
  ensureWiFi();
  unsigned long now = millis();

  if (now - lastSample >= SAMPLE_MS) {
    lastSample = now;

    float dist = readDistance();
    bool ok = dist > 2.0 && dist < 400.0;
    badReadings = ok ? 0 : badReadings + 1;

    if (ok) {
      if (lastDist < 0 || fabs(dist - lastDist) > 0.02) sameSince = now;   // value changed
      lastDist = dist;
      depthCm = sensorHeight - dist;
      pushLevel(depthCm, now);
      rateCmMin = computeRate();
    }
    rainPct  = readRainPercent();
    floatWet = (digitalRead(PIN_FLOAT) == LOW);

    state = classify(badReadings < 5);

    Serial.printf("dist=%.1f depth=%.1f R=%.2f rain=%d%% float=%d -> %s\n",
                  dist, depthCm, rateCmMin, rainPct, floatWet, STATE_TXT[state]);
  }

  if (now - lastBackend >= BACKEND_MS) {
    lastBackend = now;
    uploadToBackend();
  }
  if (now - lastCloud >= CLOUD_MS) {
    lastCloud = now;
    uploadThingSpeak();
  }
  updateOutputs();
}
