"""Clearly labeled DrainWatch demo telemetry. No value here is a field reading."""
import argparse
import json
import math
import os
import random
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

SENSORS = [
    {'id': 'S-01', 'name': 'Jembatan Citarum Bojongsoang KM 2.5', 'base_level': 70.0, 'noise': 15.0},
    {'id': 'S-02', 'name': 'Drainase Sukabirus Telkom Univ', 'base_level': 45.0, 'noise': 8.0},
    {'id': 'S-07', 'name': 'Pintu Air Kolam Retensi Andir Baleendah', 'base_level': 60.0, 'noise': 22.0},
    {'id': 'S-13', 'name': 'Saluran Pembuang Cijagra Bojongsoang', 'base_level': 75.0, 'noise': 10.0},
]


def sample(sensor, tick, rng):
    depth = 120.0
    wave = math.sin(tick * 0.15 + int(sensor['id'][-1]) * 1.5) * sensor['noise']
    level = round(max(5.0, min(depth, sensor['base_level'] + wave + (rng.random() - 0.5) * 2)), 1)
    return {
        'sensor_id': sensor['id'], 'location': sensor['name'], 'source': 'simulated',
        'timestamp': time.time(), 'distance_cm': round(depth - level, 1), 'water_level_cm': level,
        'max_capacity_cm': depth, 'flow_rate_m3h': round(max(0.5, 8 - level / 15 + rng.random() * 0.4), 1),
        'temperature_c': round(27.5 + rng.random() * 1.5, 1), 'ph': round(6.8 + rng.random() * 0.6, 1),
        'turbidity_ntu': int(40 + level * 1.2 + rng.random() * 10),
    }


def main():
    parser = argparse.ArgumentParser(description='Generate clearly labeled SIMULATED drainage telemetry')
    parser.add_argument('--url', default=os.environ.get('DRAINWATCH_SIM_URL', 'http://127.0.0.1:8000/api/v1/sensors/telemetry'))
    parser.add_argument('--interval', type=float, default=2.0)
    parser.add_argument('--cycles', type=int, default=0, help='0 = keep running; positive = stop after N batches')
    parser.add_argument('--seed', type=int, default=None, help='Optional reproducible noise seed')
    args = parser.parse_args()
    if args.interval <= 0 or args.cycles < 0:
        parser.error('interval must be positive and cycles nonnegative')
    rng = random.Random(args.seed)
    headers = {'Content-Type': 'application/json'}
    token = os.environ.get('TELEMETRY_INGEST_TOKEN')
    if token:
        headers['X-DrainWatch-Token'] = token
    print(f'DrainWatch SIMULASI (bukan pengukuran lapangan) -> {args.url}', flush=True)
    tick = 0
    failures = 0
    while not args.cycles or tick < args.cycles:
        tick += 1
        for sensor in SENSORS:
            payload = sample(sensor, tick, rng)
            request = Request(args.url, data=json.dumps(payload).encode(), headers=headers, method='POST')
            try:
                with urlopen(request, timeout=3) as response:
                    result = json.load(response)
                print(f"[SIMULATED] {sensor['id']}: {payload['water_level_cm']} cm | {result['status']}", flush=True)
            except (HTTPError, URLError, TimeoutError, ValueError, KeyError) as exc:
                print(f'[SIMULATOR ERROR] {sensor["id"]}: {exc}', flush=True)
                failures += 1
        if not args.cycles or tick < args.cycles:
            time.sleep(args.interval)
    return 1 if failures else 0


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        print('\nSimulator IoT dihentikan.')
