"""DrainWatch API. No live readings or official flood warnings are fabricated."""
import asyncio
import hmac
import json
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

from fastapi import Depends, FastAPI, Header, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError

from app.mqtt_client import MQTTManager
from app.risk import is_stale, level_status, risk_from_history
from app.schemas import CVTelemetry, PumpControlRequest, SensorTelemetry, unix_now
from app.storage import TelemetryStore
from app.websocket_manager import ws_manager

logging.basicConfig(level=logging.INFO, format='%(asctime)s [%(levelname)s] %(name)s: %(message)s')
logger = logging.getLogger('DrainWatch.Core')
BASE_DIR = Path(__file__).resolve().parents[2]
STATIC_DIR = Path(os.environ.get('DRAINWATCH_STATIC_DIR', BASE_DIR))
DB_PATH = os.environ.get('DRAINWATCH_DB_PATH', str(BASE_DIR / 'backend' / 'data' / 'telemetry.sqlite3'))
ORIGINS = [v.strip() for v in os.environ.get('DRAINWATCH_ALLOWED_ORIGINS', 'http://localhost:8000,http://127.0.0.1:8000').split(',') if v.strip()]


def env_flag(name: str, default: bool = False) -> bool:
    return os.environ.get(name, str(default)).strip().lower() in {'1', 'true', 'yes'}


SYSTEM_STATE = {'cv_feeds': {}, 'pump_status': {}}


def token_matches(configured: str | None, supplied: str | None) -> bool:
    return bool(configured and supplied and hmac.compare_digest(configured.encode(), supplied.encode()))


def local_or_token(configured: str | None, supplied: str | None, host: str | None) -> bool:
    if configured:
        return token_matches(configured, supplied)
    return host in {'127.0.0.1', '::1', 'localhost'}


def websocket_origin_allowed(socket: WebSocket) -> bool:
    origin = socket.headers.get('origin')
    if not origin:
        # CLI and device WebSocket clients send no browser Origin.
        return True
    return origin in ORIGINS or (urlparse(origin).scheme in {'http', 'https'} and urlparse(origin).netloc == socket.headers.get('host'))


def require_ingest(request: Request, token: str | None):
    if not local_or_token(os.environ.get('TELEMETRY_INGEST_TOKEN'), token, request.client.host if request.client else None):
        raise HTTPException(status_code=401, detail='Remote ingest requires TELEMETRY_INGEST_TOKEN')


def require_read(request: Request, x_drainwatch_read_token: str | None = Header(None)):
    if not local_or_token(os.environ.get('TELEMETRY_READ_TOKEN'), x_drainwatch_read_token, request.client.host if request.client else None):
        raise HTTPException(status_code=401, detail='Remote telemetry reads require TELEMETRY_READ_TOKEN')


def websocket_reader_allowed(socket: WebSocket) -> bool:
    return websocket_origin_allowed(socket) and local_or_token(os.environ.get('TELEMETRY_READ_TOKEN'), socket.headers.get('x-drainwatch-read-token'), socket.client.host if socket.client else None)


def store() -> TelemetryStore:
    return app.state.telemetry_store


def enriched(observation: dict, horizon: int = 30, now: float | None = None) -> dict:
    now = unix_now() if now is None else now
    history = store().history(observation['sensor_id'], observation['source'], limit=100, since=observation['timestamp'] - 900, until=observation['timestamp'])
    return {**observation, 'stale': is_stale(observation, now), 'risk': risk_from_history(history, observation, now, horizon)}


def all_sensors() -> dict:
    now = unix_now()
    return {sensor_id: enriched(observation, now=now) for sensor_id, observation in store().latest().items()}


def system_summary(sensors: dict) -> dict:
    active = [s for s in sensors.values() if not s['stale']]
    live = [s for s in active if s['source'] == 'live']
    # Real-declared counters exclude synthetic/test observations.
    return {
        'total_sensors': len(sensors),
        'critical_count': sum(s['status'] == 'critical' for s in live),
        'warning_count': sum(s['status'] == 'warning' for s in live),
        'normal_count': sum(s['status'] == 'normal' for s in live),
        'stale_count': len(sensors) - len(active),
        'source_counts': {k: sum(s['source'] == k for s in active) for k in ['live', 'simulated', 'test', 'unknown']},
    }


async def accept_telemetry(payload: SensorTelemetry, transport: str) -> dict:
    now = unix_now()
    data = payload.model_dump(exclude_none=False)
    data.update(
        timestamp=payload.timestamp if payload.timestamp is not None else now,
        timestamp_source='device' if payload.timestamp is not None else 'server_receipt',
        received_at=now,
        status=level_status(payload.water_level_cm),
        ingest_transport=transport,
        provenance={'live': 'device_declared_not_field_verified', 'simulated': 'simulation', 'test': 'transport_test_not_field_observation', 'unknown': 'unverified_source'}[payload.source],
    )
    # QoS duplicates are ignored when the same sensor/source/timestamp is observed twice.
    inserted = store().save(data)
    current = store().latest(payload.sensor_id)[payload.sensor_id]
    current_enriched = enriched(current, now=now)
    if inserted:
        sensors = all_sensors()
        await ws_manager.broadcast_json('telemetry', {
            'type': 'SENSOR_UPDATE', 'sensor_id': payload.sensor_id, 'data': current_enriched,
            'system_summary': system_summary(sensors),
        })
    return {'inserted': inserted, 'observation': current_enriched}


async def handle_mqtt_message(topic: str, data: dict):
    parts = topic.split('/')
    if len(parts) != 4 or parts[:2] != ['drainwatch', 'sensor'] or parts[3] != 'telemetry':
        return
    try:
        payload = SensorTelemetry.model_validate(data)
        if payload.sensor_id != parts[2]:
            raise ValueError('MQTT topic sensor ID does not match payload')
        await accept_telemetry(payload, 'mqtt')
    except (ValueError, ValidationError):
        logger.warning('Rejected invalid MQTT telemetry for %s', parts[2])


mqtt_mgr = MQTTManager(
    broker_host=os.environ.get('MQTT_BROKER', 'localhost'),
    broker_port=int(os.environ.get('MQTT_PORT', '1883')),
    username=os.environ.get('MQTT_USER'),
    password=os.environ.get('MQTT_PASSWORD'),
    tls=env_flag('MQTT_TLS'),
    enabled=env_flag('MQTT_ENABLED', True),
    on_message_callback=handle_mqtt_message,
)


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.telemetry_store = TelemetryStore(DB_PATH)
    SYSTEM_STATE['cv_feeds'].clear()
    SYSTEM_STATE['pump_status'].clear()
    mqtt_mgr.start(asyncio.get_running_loop())
    logger.info('DrainWatch backend online; physical actuator control disabled unless explicitly configured.')
    try:
        yield
    finally:
        mqtt_mgr.stop()
        app.state.telemetry_store.close()


app = FastAPI(title='DrainWatch Core API', version='3.0.0', lifespan=lifespan,
              description='Drainage telemetry, camera estimates, and experimental risk trends. Not an official flood warning service.')
app.add_middleware(CORSMiddleware, allow_origins=ORIGINS, allow_credentials=False, allow_methods=['GET', 'POST'], allow_headers=['Content-Type', 'X-DrainWatch-Token', 'X-DrainWatch-Read-Token'])


@app.middleware('http')
async def no_cache_telemetry(request, call_next):
    response = await call_next(request)
    if request.url.path.startswith('/api/v1/'):
        response.headers['Cache-Control'] = 'no-store'
    return response


@app.websocket('/ws/telemetry')
async def websocket_telemetry_endpoint(websocket: WebSocket):
    if not websocket_reader_allowed(websocket):
        await websocket.close(code=1008)
        return
    try:
        sensors = all_sensors()
        snapshot = {'type': 'INITIAL_SNAPSHOT', 'sensors': sensors, 'cv_feeds': SYSTEM_STATE['cv_feeds'], 'pump_status': SYSTEM_STATE['pump_status'], 'system_summary': system_summary(sensors)}
        await ws_manager.connect(websocket, channel='telemetry', initial_message=snapshot)
        while True:
            await websocket.receive_text()
    except (WebSocketDisconnect, RuntimeError, TimeoutError):
        pass
    finally:
        await ws_manager.disconnect(websocket, channel='telemetry')


@app.websocket('/ws/video_feed')
async def websocket_video_feed_endpoint(websocket: WebSocket):
    if not websocket_reader_allowed(websocket):
        await websocket.close(code=1008)
        return
    await ws_manager.connect(websocket, channel='video_feed')
    try:
        while True:
            await websocket.receive_text()
    except (WebSocketDisconnect, RuntimeError):
        pass
    finally:
        await ws_manager.disconnect(websocket, channel='video_feed')


def reject_nonfinite(value: str):
    raise ValueError('Non-finite JSON value: ' + value)


@app.websocket('/ws/cv_ingest')
async def websocket_cv_ingest_endpoint(websocket: WebSocket):
    if not websocket_origin_allowed(websocket) or not local_or_token(os.environ.get('CV_INGEST_TOKEN'), websocket.headers.get('x-drainwatch-token'), websocket.client.host if websocket.client else None):
        await websocket.close(code=1008)
        return
    await websocket.accept()
    try:
        while True:
            text = await websocket.receive_text()
            if len(text) > 1_500_000:
                await websocket.close(code=1009)
                return
            try:
                raw = json.loads(text, parse_constant=reject_nonfinite)
                json.dumps(raw, allow_nan=False)  # also reject overflowed exponent values in extra metadata
                payload = CVTelemetry.model_validate(raw)
            except (ValueError, ValidationError):
                await websocket.send_json({'type': 'ERROR', 'message': 'Invalid CV frame or metadata'})
                continue
            metadata = payload.model_dump(exclude={'frame_base64', 'camera_id'})
            metadata['received_at'] = unix_now()
            # Untested estimates must not be presented as verified safety alerts.
            if metadata.get('source') in {'demo', 'simulated', 'unknown'} or metadata.get('model_mode') in {'demo', 'generic'}:
                metadata['alert'] = False
            SYSTEM_STATE['cv_feeds'][payload.camera_id] = metadata
            await ws_manager.broadcast_json('video_feed', {'type': 'CV_FRAME', 'camera_id': payload.camera_id, 'frame': payload.frame_base64, 'metadata': metadata})
    except (WebSocketDisconnect, RuntimeError):
        pass


@app.get('/api/v1/health', dependencies=[Depends(require_read)])
async def health_check():
    sensors = all_sensors()
    sources = {s['source'] for s in sensors.values() if not s['stale']}
    mode = 'none' if not sources else ('mixed' if len(sources) > 1 else next(iter(sources)))
    return {
        'status': 'online', 'version': '3.0.0', 'data_mode': mode,
        'tracked_sensors': len(sensors), 'active_sensors': len([s for s in sensors.values() if not s['stale']]),
        'mqtt_connected': mqtt_mgr.connected,
        'active_clients_telemetry': len(ws_manager.active_channels.get('telemetry', set())),
        'active_clients_video': len(ws_manager.active_channels.get('video_feed', set())),
        'pump_control_enabled': pump_enabled(),
        'last_cv_frames': SYSTEM_STATE['cv_feeds'],
        'system_summary': system_summary(sensors),
    }


@app.get('/api/v1/sensors', dependencies=[Depends(require_read)])
async def get_sensors():
    return all_sensors()


@app.get('/api/v1/sensors/{sensor_id}/history', dependencies=[Depends(require_read)])
async def get_history(sensor_id: str, limit: int = Query(100, ge=1, le=1000), source: str | None = Query(None, pattern='^(live|simulated|test|unknown)$')):
    latest = store().latest(sensor_id).get(sensor_id)
    if latest is None:
        raise HTTPException(status_code=404, detail='Unknown sensor')
    selected_source = source or latest['source']
    return {'sensor_id': sensor_id, 'source': selected_source, 'samples': store().history(sensor_id, selected_source, limit)}


@app.get('/api/v1/sensors/{sensor_id}/risk', dependencies=[Depends(require_read)])
async def get_risk(sensor_id: str, horizon_minutes: int = Query(30, ge=1, le=60)):
    observation = store().latest(sensor_id).get(sensor_id)
    if observation is None:
        raise HTTPException(status_code=404, detail='Unknown sensor')
    return enriched(observation, horizon_minutes)['risk']


@app.post('/api/v1/sensors/telemetry')
async def ingest_http_telemetry(payload: SensorTelemetry, request: Request, x_drainwatch_token: str | None = Header(None)):
    require_ingest(request, x_drainwatch_token)
    result = await accept_telemetry(payload, 'http')
    return {'status': 'success', **result}


def pump_enabled() -> bool:
    # No actuation on an unauthenticated MQTT transport; automatic actuation removed entirely.
    return env_flag('PUMP_CONTROL_ENABLED') and bool(os.environ.get('PUMP_CONTROL_TOKEN')) and bool(mqtt_mgr.username and mqtt_mgr.password)


@app.post('/api/v1/pump/control')
async def control_pump(req: PumpControlRequest, x_drainwatch_token: str | None = Header(None)):
    if not pump_enabled():
        raise HTTPException(status_code=403, detail='Physical pump control is disabled')
    if not token_matches(os.environ.get('PUMP_CONTROL_TOKEN'), x_drainwatch_token):
        raise HTTPException(status_code=401, detail='Invalid operator token')
    sensor = store().latest(req.sensor_id).get(req.sensor_id)
    if not sensor or sensor['source'] != 'live' or (req.state == 'ON' and is_stale(sensor, unix_now())):
        raise HTTPException(status_code=409, detail='Pump requires a known live device; ON additionally requires fresh telemetry')
    if not mqtt_mgr.connected:
        raise HTTPException(status_code=503, detail='MQTT broker offline; no command sent')
    if not mqtt_mgr.publish_command(f'drainwatch/sensor/{req.sensor_id}/pump', {'state': req.state}):
        raise HTTPException(status_code=503, detail='MQTT publish failed; no actuation confirmed')
    # This is a requested state, never a claim that the relay physically moved.
    SYSTEM_STATE['pump_status'][req.sensor_id] = {'requested_state': req.state, 'confirmed': False, 'timestamp': unix_now()}
    await ws_manager.broadcast_json('telemetry', {'type': 'PUMP_STATE_CHANGE', 'sensor_id': req.sensor_id, 'state': req.state, 'confirmed': False})
    return {'status': 'command_requested', 'sensor_id': req.sensor_id, 'pump_state': req.state, 'confirmed': False}


@app.get('/')
async def serve_dashboard():
    index_path = STATIC_DIR / 'index.html'
    if index_path.is_file():
        return FileResponse(index_path)
    return {'status': 'online', 'message': 'DrainWatch Core API'}


for static_name in ['css', 'js', 'assets']:
    static_path = STATIC_DIR / static_name
    if static_path.is_dir():
        app.mount(f'/{static_name}', StaticFiles(directory=str(static_path)), name=f'{static_name}_static')


if __name__ == '__main__':
    import uvicorn
    uvicorn.run('app.main:app', host='127.0.0.1', port=8000)
