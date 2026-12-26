"""API contract regression tests; no actual sensor, broker, CV model or pump is required."""
import base64
import os
import tempfile
import time
import unittest
from pathlib import Path

os.environ['MQTT_ENABLED'] = 'false'
os.environ['DRAINWATCH_DB_PATH'] = ':memory:'
os.environ['TELEMETRY_READ_TOKEN'] = 'test-reader-not-a-real-secret'
os.environ['TELEMETRY_INGEST_TOKEN'] = 'test-telemetry-not-a-real-secret'
os.environ['CV_INGEST_TOKEN'] = 'test-camera-not-a-real-secret'
os.environ['PUMP_CONTROL_ENABLED'] = 'false'

from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect
from app.main import app, handle_mqtt_message
from app.storage import TelemetryStore
from app.risk import risk_from_history
from app import main

HEADERS = {'X-DrainWatch-Token': os.environ['TELEMETRY_INGEST_TOKEN']}
READ_HEADERS = {'X-DrainWatch-Read-Token': os.environ['TELEMETRY_READ_TOKEN']}


def packet(sensor_id='TEST-01', level=30, source='live', timestamp=None, **fields):
    data = {'sensor_id': sensor_id, 'source': source, 'distance_cm': 120 - level, 'water_level_cm': level, 'max_capacity_cm': 120}
    if timestamp is not None:
        data['timestamp'] = timestamp
    return {**data, **fields}


class APIContractTest(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(app, headers=READ_HEADERS)
        self.client.__enter__()

    def tearDown(self):
        self.client.__exit__(None, None, None)

    def post(self, data):
        return self.client.post('/api/v1/sensors/telemetry', json=data, headers=HEADERS)

    def test_empty_and_auth(self):
        self.assertEqual(self.client.get('/api/v1/sensors').json(), {})
        denied=self.client.get('/api/v1/sensors',headers={'X-DrainWatch-Read-Token':'bad'}); self.assertEqual(denied.status_code,401); self.assertEqual(denied.headers['Cache-Control'],'no-store')
        health = self.client.get('/api/v1/health').json()
        self.assertEqual(health['data_mode'], 'none')
        self.assertFalse(health['pump_control_enabled'])
        self.assertFalse(health['mqtt_connected'])
        self.assertEqual(self.client.post('/api/v1/sensors/telemetry', json=packet()).status_code, 401)
        self.assertEqual(self.client.get('/').status_code, 200)
        self.assertEqual(self.client.get('/assets/drainwatch-logo.png').status_code, 200)

    def test_telemetry_validation_and_provenance(self):
        for payload in [packet(sensor_id='S/evil'), packet(level=-1), packet(ph=14.1), packet(latitude=-6), packet(distance_cm=30), packet(timestamp=time.time()+400), packet(source='fake')]:
            self.assertEqual(self.post(payload).status_code, 422, payload)
        result = self.post(packet(level=82, location='Test location', latitude=-6.9, longitude=107.6))
        self.assertEqual(result.status_code, 200)
        obs = result.json()['observation']
        self.assertEqual(obs['status'], 'critical')
        self.assertEqual(obs['source'], 'live')
        self.assertEqual(obs['provenance'], 'device_declared_not_field_verified')
        self.assertEqual(obs['timestamp_source'], 'server_receipt')
        for k in ['flow_rate_m3h', 'temperature_c', 'ph', 'turbidity_ntu']:
            self.assertIsNone(obs[k])
        self.assertFalse(obs['stale'])

    def test_history_risk_and_simulation_isolation(self):
        now = time.time()
        for t, level in [(now-30, 20), (now-20, 25), (now-10, 30)]:
            self.assertEqual(self.post(packet(level=level, timestamp=t)).status_code, 200)
        self.assertFalse(self.post(packet(level=30, timestamp=now-10)).json()['inserted'])
        # Out-of-order samples remain historical; synthetic data cannot overwrite current live stream.
        self.assertTrue(self.post(packet(level=10, timestamp=now-40)).json()['inserted'])
        self.post(packet(level=100, source='simulated', timestamp=now))
        current = self.client.get('/api/v1/sensors').json()['TEST-01']
        self.assertEqual((current['source'], current['water_level_cm']), ('live', 30))
        history = self.client.get('/api/v1/sensors/TEST-01/history').json()['samples']
        self.assertEqual([s['water_level_cm'] for s in history], [10, 20, 25, 30])
        self.assertEqual(len(self.client.get('/api/v1/sensors/TEST-01/history?source=simulated').json()['samples']), 1)
        self.assertEqual(self.post(packet(sensor_id='NETWORK-TEST',source='test')).json()['observation']['provenance'],'transport_test_not_field_observation')
        self.assertEqual(self.client.get('/api/v1/health').json()['system_summary']['source_counts']['test'],1)
        risk = self.client.get('/api/v1/sensors/TEST-01/risk?horizon_minutes=10').json()
        self.assertGreater(risk['trend_cm_per_min'], 0)
        self.assertEqual(risk['confidence'], 'limited')
        self.assertFalse(risk['validated_flood_forecast'])
        self.assertEqual(risk['projection_cm'], 120)

    def test_stale_and_unknown_data(self):
        obs = self.post(packet(timestamp=time.time() - 500)).json()['observation']
        self.assertTrue(obs['stale'])
        self.assertIsNone(obs['risk']['projection_cm'])
        legacy = packet(sensor_id='LEGACY'); legacy.pop('source')
        self.assertEqual(self.post(legacy).json()['observation']['source'], 'unknown')
        self.assertEqual(self.client.get('/api/v1/sensors/not-found/history').status_code, 404)

    def test_websocket_sensor_events(self):
        with self.client.websocket_connect('/ws/telemetry') as ws:
            self.assertEqual(ws.receive_json()['type'], 'INITIAL_SNAPSHOT')
            self.post(packet(source='simulated'))
            message = ws.receive_json()
            self.assertEqual(message['type'], 'SENSOR_UPDATE')
            self.assertEqual(message['data']['source'], 'simulated')
            self.assertEqual(message['system_summary']['source_counts']['simulated'], 1)
        with self.assertRaises(WebSocketDisconnect), self.client.websocket_connect('/ws/telemetry', headers={'Origin': 'https://untrusted.example'}):
            pass

    def test_cv_auth_and_provenance(self):
        with self.assertRaises(WebSocketDisconnect), self.client.websocket_connect('/ws/cv_ingest'):
            pass
        cv_headers = {'X-DrainWatch-Token': os.environ['CV_INGEST_TOKEN']}
        jpeg = base64.b64encode(b'\xff\xd8marker-test\xff\xd9').decode()
        frame = {'camera_id': 'CAM-01', 'fps': 3.0, 'blockage_percentage': 50, 'detections_count': {'plastic': 1}, 'source': 'demo', 'model': 'demo', 'estimate': 'synthetic_demo', 'alert': True, 'frame_base64': jpeg, 'model_mode': 'demo', 'metrics_validated': False, 'detections': [{'class_name': 'plastic', 'confidence': 0.5, 'bbox': [0,0,1,1]}]}
        with self.client.websocket_connect('/ws/video_feed') as video:
            with self.client.websocket_connect('/ws/cv_ingest', headers=cv_headers) as ingest:
                ingest.send_json({**frame, 'frame_base64': 'bad'})
                self.assertEqual(ingest.receive_json()['type'], 'ERROR')
                ingest.send_json(frame)
                payload = video.receive_json()
                self.assertEqual(payload['type'], 'CV_FRAME')
                self.assertEqual(payload['metadata']['source'], 'demo')
                self.assertEqual(payload['metadata']['estimate'], 'synthetic_demo')
                self.assertFalse(payload['metadata']['alert'])
                self.assertEqual(payload['metadata']['detections'][0]['class_name'], 'plastic')
                self.assertEqual(payload['frame'], jpeg)

    def test_pump_disabled(self):
        self.assertEqual(self.client.post('/api/v1/pump/control', json={'sensor_id': 'TEST-01', 'state': 'ON'}, headers=HEADERS).status_code, 403)
        self.assertEqual(self.client.post('/api/v1/pump/control', json={'sensor_id': 'TEST-01', 'state': 'INVALID'}, headers=HEADERS).status_code, 422)


class StorageTest(unittest.TestCase):
    def test_sqlite_survives_restart(self):
        with tempfile.TemporaryDirectory() as tempdir:
            db = str(Path(tempdir) / 'telemetry.sqlite3')
            sample = {'sensor_id': 'A', 'source': 'live', 'timestamp': 50.0, 'received_at': 60.0, 'water_level_cm': 25}
            store = TelemetryStore(db)
            self.assertTrue(store.save(sample))
            self.assertFalse(store.save(sample))
            store.save({**sample, 'source': 'simulated', 'timestamp': 100.0})
            store.close()
            store = TelemetryStore(db)
            self.assertEqual(store.latest('A')['A'], sample)
            self.assertEqual(len(store.history('A', 'simulated')), 1)
            store.close()


if __name__ == '__main__':
    unittest.main()
