"""DrainWatch MicroPython sensor — measured ultrasound only, no remote relay commands."""
import time
import ujson
import machine
import network
from umqtt.simple import MQTTClient

# Replace placeholders locally; never commit actual deployed credentials.
WIFI_SSID = 'YOUR_WIFI_SSID'
WIFI_PASSWORD = 'YOUR_WIFI_PASSWORD'
MQTT_BROKER = '192.168.1.100'
MQTT_USER = None
MQTT_PASSWORD = None
SENSOR_ID = 'S-01'
SENSOR_LOCATION = 'Configure installation site'
TOTAL_DEPTH_CM = 120.0  # Calibrate at installation.
TOPIC_TELEMETRY = ('drainwatch/sensor/' + SENSOR_ID + '/telemetry').encode()
PIN_TRIG = machine.Pin(5, machine.Pin.OUT)
PIN_ECHO = machine.Pin(18, machine.Pin.IN)
PIN_RELAY = machine.Pin(23, machine.Pin.OUT, value=1)  # Fail-safe OFF; no command subscription.


def connect_wifi():
    wlan = network.WLAN(network.STA_IF)
    wlan.active(True)
    if not wlan.isconnected():
        wlan.connect(WIFI_SSID, WIFI_PASSWORD)
        for _ in range(40):
            if wlan.isconnected():
                break
            time.sleep_ms(250)
    if not wlan.isconnected():
        raise OSError('Wi-Fi unavailable')
    return wlan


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


def main():
    while True:
        client = None
        try:
            wlan = connect_wifi()
            client = MQTTClient('ESP32_' + SENSOR_ID, MQTT_BROKER, user=MQTT_USER, password=MQTT_PASSWORD, keepalive=30)
            client.connect()
            while wlan.isconnected():
                dist = read_distance_cm()
                if dist is None:
                    print('Invalid echo: no observation published')
                else:
                    payload = ujson.dumps({
                        'sensor_id': SENSOR_ID, 'location': SENSOR_LOCATION, 'source': 'live',
                        'water_level_cm': round(TOTAL_DEPTH_CM - dist, 1),
                        'distance_cm': round(dist, 1), 'max_capacity_cm': TOTAL_DEPTH_CM,
                    })
                    # No unsynchronized timestamp or fabricated chemical/debit measurements.
                    client.publish(TOPIC_TELEMETRY, payload.encode(), qos=1)
                    print('Measurement sent')
                time.sleep(2)
        except (OSError, ValueError) as exc:
            print('Connection/sensor error:', exc)
        finally:
            PIN_RELAY.value(1)
            if client:
                try:
                    client.disconnect()
                except OSError:
                    pass
        time.sleep(3)


if __name__ == '__main__':
    main()
