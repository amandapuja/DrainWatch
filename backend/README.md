# DrainWatch 3.0 core API (experimental)

This service is an acquisition and visualization prototype, not an official flood warning system. It starts empty. It never invents live readings, field verification, model accuracy, or actuation acknowledgements.

## Local demo (no hardware required)

From the repository root:

```sh
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Open <http://127.0.0.1:8000/> and select the live backend connection in the dashboard. An initial empty dashboard is correct until a device or explicit simulator sends data. In another terminal, run:

```sh
python simulator_iot.py --seed 42
```

The simulator sends `source=simulated`. It does not represent any measurement at the named locations. It requires only Python's standard library. For finite integration tests use `--cycles 5 --interval 2`.

If a real MQTT broker is unavailable, the REST/WebSocket service still works. Set `MQTT_ENABLED=false` to skip MQTT altogether. For a local test, avoid binding the backend to a public interface. The application supports an explicit ingest token for clients outside loopback:

| Variable | Purpose |
| --- | --- |
| `DRAINWATCH_DB_PATH` | SQLite file path; default `backend/data/telemetry.sqlite3`, Docker `/data/telemetry.sqlite3`. |
| `MQTT_ENABLED` | Default `true`; `false` skips MQTT. |
| `MQTT_BROKER`, `MQTT_PORT` | Default `localhost:1883`, compose `mosquitto:1883`. |
| `MQTT_USER`, `MQTT_PASSWORD`, `MQTT_TLS` | Broker credentials and TLS (default false, use CA-verified TLS on trusted broker deployments). |
| `TELEMETRY_INGEST_TOKEN` | Header `X-DrainWatch-Token` for HTTP ingest. Without it, only loopback may ingest. |
| `CV_INGEST_TOKEN` | Same header for `/ws/cv_ingest`. Without it, only loopback may ingest. |
| `DRAINWATCH_ALLOWED_ORIGINS` | Comma-separated frontend origins; only explicit origins and same-origin WebSockets. |
| `DRAINWATCH_STATIC_DIR` | Optional directory containing `index.html`, `assets/`, `css/`, and `js/`. |
| `PUMP_CONTROL_ENABLED`, `PUMP_CONTROL_TOKEN` | Disabled by default. No automatic pump control. See Safety below. |

Generate strong secrets privately and export them locally, never in Git or browser JavaScript. When using Docker Compose, set `TELEMETRY_INGEST_TOKEN` in your shell before startup and before running the host simulator (host-to-container network is not loopback inside the container). Also set `CV_INGEST_TOKEN` before running the CV worker outside the container. Run `docker compose up --build`; SQLite is stored in a persistent named volume. The broker is anonymous **only for the local demo** and binds the host port to loopback. `docker compose down` preserves data; deleting volumes deletes history.

## ESP32 / MQTT

- Configure unique sensor ID, installation location, Wi-Fi and broker credentials on the device; calibrate `TOTAL_DRAIN_DEPTH_CM` at its actual installed location.
- Publish to `drainwatch/sensor/<sensor_id>/telemetry`. The sensor ID in the message must match the topic. Invalid geometry, non-finite data, wrong IDs and unsupported sources are rejected.
- Arduino and MicroPython firmware publish ultrasound distance and derived water level only. They omit unsynchronized device time; the backend records `timestamp_source=server_receipt` instead. A failed echo is skipped rather than reported as an empty drain. Values for pH, flow, temperature and turbidity remain `null` until actual sensors supply them.
- Firmware reports `source=live` as a device declaration; the value is not independently field-verified. Older firmware without source is `unknown`. For actual field deployment replace the demo broker configuration with authenticated TLS, per-device credentials and ACLs limiting each node to its own topics; restrict dashboard readers to authorized operators, add device clock synchronization, secure device transport, hardware calibration and test failure/packet-loss handling. The provided firmware still uses plain LAN MQTT and must not be exposed over an untrusted network.

Example valid payload (illustrative schema only, not a measured installation):

```json
{"sensor_id":"EXAMPLE-01","source":"simulated","distance_cm":90.0,"water_level_cm":30.0,"max_capacity_cm":120.0}
```

## Read APIs and updates

- `GET /api/v1/health`: availability (`mqtt_connected`, `data_mode`, sensor counts, pump-control enabled). `status=online` only means API process reachable, not active sensors.
- `GET /api/v1/sensors`: mapping of IDs to latest selected readings. Real declarations take precedence over unknown and simulated streams for the same ID, even if stale. Each record contains `source`, `provenance`, `timestamp_source`, `received_at`, `stale`, optional measurements, and experimental `risk`.
- `GET /api/v1/sensors/{id}/history?limit=100&source=simulated`: chronological recent samples for one provenance stream. `source` defaults to selected current stream. Limit 1–1000.
- `GET /api/v1/sensors/{id}/risk?horizon_minutes=30`: experimental projection, 1–60 minute horizon. Uses least squares water-level slope from up to 100 samples in the last 15 minutes of the same provenance. At least three distinct samples over ten seconds are required. Stale readings (>120 seconds since observation or receipt) do not project. Current/projected bands use example thresholds 50/80 cm and unknown site-specific flood conditions; they are not calibrated probability, LSTM, or an official warning. `validated_flood_forecast=false`.
- `/ws/telemetry`: `INITIAL_SNAPSHOT` then `SENSOR_UPDATE`, `system_summary` includes stale/source counts.
- `/ws/cv_ingest`: validated JPEG and model/provenance metadata relayed to `/ws/video_feed`. Generic/demo alerts are disabled; worker metadata is not verified field accuracy. Video feeds are for trusted operators on a local network; use authenticated access controls at a reverse proxy before production.
- `/api/v1/docs` is not registered; FastAPI interactive API schema is `/docs`.

## Safety and limits

Default pump control is disabled on the backend and device; no automatic actuation. The optional manual API requires explicit opt-in, an operator token, credentialed MQTT, a declared live device, broker connection, and fresh telemetry for ON. The reply reports only that a command was accepted for publishing, not a physical relay acknowledgement. The Arduino example disables remote control by default and includes an OFF timeout; MicroPython example never subscribes to relay commands. Do not enable control on field hardware until proper interlocks, independent cutoffs, authorization, per-device ACLs, and supervised commissioning exist.

The SQLite database is persistent and indexed by stream, but it has no retention policy, replication, or backups yet; use operational retention/backup planning before a long deployment. Hardware, field conditions, calibration, production MQTT security and flood forecast accuracy still require real testing.

## Regression tests

```sh
python -m pip install -r backend/requirements-dev.txt
# Linux/macOS:
PYTHONPATH=backend python -m unittest discover -s backend/tests -v
# Windows PowerShell:
# $env:PYTHONPATH="backend"; python -m unittest discover -s backend/tests -v
```

Tests intentionally use in-memory or temporary SQLite, synthetic measurements, a mocked local transport, and no real pump or device. They cover auth, invalid payloads, missing data, source isolation, duplicate and stale readings, risk calculation, database persistence, WebSocket telemetry and CV relays, and pump disabled by default.

## V6 remote read security

Remote `/api/v1/health`, `/api/v1/sensors`, history and risk require the header `X-DrainWatch-Read-Token` matching `TELEMETRY_READ_TOKEN`. Without that env setting only loopback clients may read; Docker host-to-container traffic is not loopback, so configure a private read token before running Compose and the browser reader. Set `DRAINWATCH_ALLOWED_ORIGINS` to the exact deployed web origin. Browser V6 IoT supports read-only authenticated HTTPS polling; it does not expose or persist the token. Secure public deployment needs an external HTTPS host, authenticated MQTT or device ingestion, persistent SQLite volume, and authorization/retention/backup planning. WebSocket read endpoints also require the configured header when token set; browser legacy panel must use REST instead of placing tokens in WS URLs. Hardware remains unconnected unless the operator explicitly configures it. `source=test` is an explicit transport check, not physical telemetry, and is excluded from live alert counts.
