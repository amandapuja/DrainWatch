"""Asynchronous MQTT bridge with reconnect and explicit availability."""
import asyncio
import json
import logging
import uuid
from typing import Optional, Callable
import paho.mqtt.client as mqtt

logger = logging.getLogger('DrainWatch.MQTT')


class MQTTManager:
    def __init__(self, broker_host='localhost', broker_port=1883, username=None, password=None, tls=False, enabled=True, on_message_callback: Optional[Callable] = None):
        self.broker_host, self.broker_port = broker_host, broker_port
        self.username, self.password = username, password
        self.enabled = enabled
        self.on_message_callback = on_message_callback
        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.connected = False
        self._started = False
        self.client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2, client_id=f'DrainWatch-backend-{uuid.uuid4().hex[:8]}')
        if username and password:
            self.client.username_pw_set(username, password)
        if tls:
            # System CA bundle; do not disable certificate verification.
            self.client.tls_set()
        self.client.reconnect_delay_set(min_delay=1, max_delay=30)
        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.client.on_message = self._on_message

    def _on_connect(self, client, userdata, flags, reason_code, properties=None):
        self.connected = reason_code == 0
        if self.connected:
            client.subscribe('drainwatch/sensor/+/telemetry', qos=1)
            logger.info('MQTT connected to %s:%s', self.broker_host, self.broker_port)
        else:
            logger.warning('MQTT connection rejected: %s', reason_code)

    def _on_disconnect(self, client, userdata, flags, reason_code, properties=None):
        self.connected = False
        logger.info('MQTT disconnected: %s', reason_code)

    def _on_message(self, client, userdata, msg):
        if len(msg.payload) > 16_384:
            logger.warning('Discarded oversized MQTT telemetry')
            return
        try:
            def reject_nonfinite(value):
                raise ValueError('nonfinite JSON')
            payload = json.loads(msg.payload.decode('utf-8'), parse_constant=reject_nonfinite)
            if not isinstance(payload, dict):
                raise ValueError('payload is not an object')
            if self.loop and self.on_message_callback and self.loop.is_running():
                job = asyncio.run_coroutine_threadsafe(self.on_message_callback(msg.topic, payload), self.loop)
                job.add_done_callback(self._log_callback_error)
        except (ValueError, UnicodeError):
            logger.warning('Discarded malformed MQTT telemetry')

    @staticmethod
    def _log_callback_error(job):
        try:
            job.result()
        except Exception:
            logger.exception('MQTT telemetry callback failed')

    def start(self, loop):
        self.loop = loop
        if not self.enabled:
            logger.info('MQTT disabled; HTTP ingest still available')
            return
        try:
            self.client.connect_async(self.broker_host, self.broker_port, keepalive=60)
            self.client.loop_start()
            self._started = True
        except Exception:
            logger.exception('MQTT startup failed; HTTP and WebSocket remain available')

    def stop(self):
        if self._started:
            self.client.disconnect()
            self.client.loop_stop()
        self.connected = False
        self._started = False
        self.loop = None

    def publish_command(self, topic: str, payload: dict) -> bool:
        if not self.connected:
            return False
        try:
            result = self.client.publish(topic, json.dumps(payload), qos=1, retain=False)
            # Accepted for MQTT transmission; not device acknowledgement.
            return result.rc == mqtt.MQTT_ERR_SUCCESS
        except Exception:
            logger.exception('MQTT command publish failed')
            return False
