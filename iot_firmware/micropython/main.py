"""DrainWatch MicroPython sensor — USB newline JSON; optional local MQTT; relay OFF."""
import time
import ujson
import machine

# Site-specific calibration: confirm only after measuring installed sensor-to-bottom distance.
CALIBRATION_CONFIRMED = False
TOTAL_DEPTH_CM = 120.0  # Illustrative value; replace with installed measurement.
SENSOR_ID = 'S-01'
SENSOR_LOCATION = 'Configure installation site'
ENABLE_MQTT = False  # USB operates independently of Wi-Fi or broker.
WIFI_SSID = 'YOUR_WIFI_SSID'
WIFI_PASSWORD = 'YOUR_WIFI_PASSWORD'
MQTT_BROKER = '192.168.1.100'
MQTT_USER = None
MQTT_PASSWORD = None
TOPIC_TELEMETRY = ('drainwatch/sensor/' + SENSOR_ID + '/telemetry').encode()
PIN_TRIG = machine.Pin(5, machine.Pin.OUT)
PIN_ECHO = machine.Pin(18, machine.Pin.IN)
PIN_RELAY = machine.Pin(23, machine.Pin.OUT, value=1)  # Fail-safe OFF; no command subscription.


def read_distance_cm():
    readings = []
    for _ in range(5):
        PIN_TRIG.value(0)
        time.sleep_us(2)
        PIN_TRIG.value(1)
        time.sleep_us(10)
        PIN_TRIG.value(0)
        duration = machine.time_pulse_us(PIN_ECHO, 1, 30000)
        if duration > 0:
            distance = duration * 0.0343 / 2
            if 2.0 <= distance <= TOTAL_DEPTH_CM + 2.0:
                readings.append(min(distance, TOTAL_DEPTH_CM))
        time.sleep_ms(20)
    if len(readings) < 3:
        return None
    readings.sort()
    return readings[len(readings) // 2]


def optional_mqtt_client():
    # USB-only firmware doesn't need umqtt.simple or a Wi-Fi connection.
    import network
    from umqtt.simple import MQTTClient
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if not wlan.isconnected():
        wlan.connect(WIFI_SSID, WIFI_PASSWORD)
        for _ in range(8):
            if wlan.isconnected():
                break
            time.sleep_ms(250)
    if not wlan.isconnected():
        raise OSError('Wi-Fi unavailable')
    client = MQTTClient('ESP32_' + SENSOR_ID, MQTT_BROKER, user=MQTT_USER, password=MQTT_PASSWORD, keepalive=30)
    client.connect()
    return client


def main():
    client = None
    last_attempt = None
    print('[DrainWatch] USB serial JSON, independent of MQTT')
    while True:
        PIN_RELAY.value(1)
        if not CALIBRATION_CONFIRMED or TOTAL_DEPTH_CM <= 2.0:
            print('[CALIBRATION REQUIRED] Measure and set TOTAL_DEPTH_CM before telemetry')
        else:
            dist = read_distance_cm()
            if dist is None:
                print('[SENSOR ERROR] Invalid echo: no observation published')
            else:
                payload = ujson.dumps({
                    'sensor_id': SENSOR_ID, 'location': SENSOR_LOCATION, 'source': 'live',
                    'water_level_cm': round(TOTAL_DEPTH_CM - dist, 1),
                    'distance_cm': round(dist, 1), 'max_capacity_cm': TOTAL_DEPTH_CM,
                })
                # One JSON object per USB serial line. No invented ancillary measurements or unsynced device timestamp.
                print(payload)
                if ENABLE_MQTT:
                    try:
                        tick = time.ticks_ms()
                        if client is None and (last_attempt is None or time.ticks_diff(tick, last_attempt) >= 10000):
                            last_attempt = tick
                            client = optional_mqtt_client()
                        if client is not None:
                            client.publish(TOPIC_TELEMETRY, payload.encode(), qos=1)
                    except (OSError, ImportError, ValueError) as exc:
                        print('[MQTT ERROR]', exc)
                        if client is not None:
                            try:
                                client.disconnect()
                            except OSError:
                                pass
                        client = None
        time.sleep(2)


if __name__ == '__main__':
    main()
