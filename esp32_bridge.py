import json
import os
import time
import urllib.error
import urllib.request
import serial

PORT = os.environ.get("ESP32_PORT", "COM3")
BAUD = int(os.environ.get("ESP32_BAUD", "115200"))
DEVICE_ID = os.environ.get("FLOW_DEFENDER_DEVICE_ID", "FLOW-ESP32-01")
CLOUD_API_URL = os.environ.get(
    "FLOW_DEFENDER_API_URL",
    "https://flow-scenario-sentinel.vercel.app/api/readings",
)
LOCAL_API_URL = "http://127.0.0.1:3000/api/readings"
POST_INTERVAL_SEC = 1.5

_local_retry_at = 0.0


def post_json(url, payload, timeout=4.0):
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=body,
        headers={
            "Content-Type": "application/json",
            "User-Agent": "FlowDefender-ESP32-Bridge/1.0",
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read().decode("utf-8", errors="ignore")
        try:
            return resp.status, json.loads(raw)
        except json.JSONDecodeError:
            return resp.status, {}


def sync_to_backends(payload):
    global _local_retry_at
    results = []

    try:
        status, res_json = post_json(CLOUD_API_URL, payload, timeout=5.0)
        device_status = res_json.get("deviceStatus") or {}
        online_label = "ONLINE" if device_status.get("online", True) else "OFFLINE"
        sms_note = ""
        if res_json.get("smsTriggered"):
            sms_note = f" | Alert: {res_json['smsTriggered']}"
        results.append(f"Cloud: {online_label} (HTTP {status}){sms_note}")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        results.append(f"Cloud sync error: {exc}")

    now = time.monotonic()
    if now >= _local_retry_at:
        try:
            status, _ = post_json(LOCAL_API_URL, payload, timeout=0.35)
            results.append(f"Local: HTTP {status}")
        except (urllib.error.URLError, TimeoutError, OSError):
            # Avoid blocking Windows socket timeouts when local dev server is not running
            _local_retry_at = now + 30.0

    return " | ".join(results)


def send_offline_signal():
    offline_payload = {
        "deviceId": DEVICE_ID,
        "online": False,
    }
    try:
        status, _ = post_json(CLOUD_API_URL, offline_payload, timeout=4.0)
        print(f"Cloud Sync: OFFLINE (HTTP {status})")
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        print(f"Cloud offline notice failed: {exc}")

    try:
        post_json(LOCAL_API_URL, offline_payload, timeout=0.35)
    except (urllib.error.URLError, TimeoutError, OSError):
        pass


esp = None
last_post_at = 0.0
last_state = None

try:
    esp = serial.Serial(PORT, BAUD, timeout=2)
    print(f"ESP32 Connected Successfully on {PORT}!")

    while True:
        line = esp.readline().decode("utf-8", errors="ignore").strip()

        if line.startswith("{"):
            try:
                data = json.loads(line)
            except json.JSONDecodeError:
                continue

            print("---------------------------")
            print("Location:", data.get("location", "Location 2"))
            print("Water Depth:", data.get("depth_cm", 0.0), "cm")
            print("Rate of Rise:", data.get("rate_cm_min", 0.0))
            print("Rain:", data.get("rain_pct", 0), "%")
            print("Float Switch:", data.get("float", False))
            print("Status:", data.get("state", "NORMAL"))
            print("Message:", data.get("message", ""))

            now = time.monotonic()
            current_state = data.get("state")
            if last_post_at == 0.0 or current_state != last_state or (now - last_post_at) >= POST_INTERVAL_SEC:
                outbound = {
                    **data,
                    "deviceId": data.get("deviceId") or DEVICE_ID,
                    "timestamp": data.get("timestamp") or int(time.time() * 1000),
                }
                ntfy_topic = os.environ.get("FLOW_DEFENDER_NTFY_TOPIC", "").strip()
                to_number = os.environ.get("FLOW_DEFENDER_TO", "").strip()
                if ntfy_topic:
                    outbound["ntfyTopic"] = ntfy_topic
                if to_number:
                    outbound["to"] = to_number

                sync_msg = sync_to_backends(outbound)
                print(sync_msg)
                last_post_at = now
                last_state = current_state

except KeyboardInterrupt:
    print("Disconnected")
except serial.SerialException as exc:
    print(f"Serial connection lost ({PORT}): {exc}")

finally:
    if esp is not None:
        send_offline_signal()
        try:
            esp.close()
        except Exception:
            pass
