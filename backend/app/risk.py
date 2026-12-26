"""Transparent experimental risk heuristic; not a validated flood forecast."""
import math
from typing import Any

WARNING_CM = 50.0
CRITICAL_CM = 80.0
STALE_SECONDS = 120.0


def level_status(level: float) -> str:
    return 'critical' if level >= CRITICAL_CM else ('warning' if level >= WARNING_CM else 'normal')


def is_stale(observation: dict[str, Any], now: float) -> bool:
    return max(now - observation['timestamp'], now - observation['received_at']) > STALE_SECONDS


def risk_from_history(history: list[dict[str, Any]], observation: dict[str, Any], now: float, horizon_minutes: int = 30) -> dict[str, Any]:
    # Fit least-squares slope on a single source, last 15 minutes. Require at least three distinct
    # points spanning 10 seconds. These guardrails are engineering heuristics, not statistical validation.
    last = float(observation['timestamp'])
    samples = [s for s in history if s['source'] == observation['source'] and last - 900 <= s['timestamp'] <= last]
    samples = sorted(samples, key=lambda s: s['timestamp'])
    count = len(samples)
    span = (samples[-1]['timestamp'] - samples[0]['timestamp']) if count else 0
    result = {
        'method': 'linear_trend',
        'sample_count': count,
        'sample_span_seconds': round(span, 1),
        'source': observation['source'],
        'level': observation['status'],
        'trend_cm_per_min': None,
        'projection_cm': None,
        'horizon_minutes': horizon_minutes,
        'projected_status': None,
        'confidence': 'insufficient_data',
        'stale': is_stale(observation, now),
        'thresholds_cm': {'warning': WARNING_CM, 'critical': CRITICAL_CM},
        'validated_flood_forecast': False,
        'notice': 'Experimental linear projection and uncalibrated alert bands; not an official flood warning.',
    }
    if result['stale'] or count < 3 or span < 10:
        result['reason'] = 'stale_observation' if result['stale'] else 'need_3_samples_over_10s'
        return result
    x = [(s['timestamp'] - samples[0]['timestamp']) / 60 for s in samples]
    y = [s['water_level_cm'] for s in samples]
    mx, my = sum(x) / count, sum(y) / count
    denominator = sum((v - mx) ** 2 for v in x)
    if denominator <= 0:
        result['reason'] = 'insufficient_time_variation'
        return result
    slope = sum((a - mx) * (b - my) for a, b in zip(x, y)) / denominator
    projection = observation['water_level_cm'] + slope * horizon_minutes
    # Physical bounds prevent negative levels; cap only if device supplied measured capacity.
    projection = max(0, projection)
    if observation['max_capacity_cm'] is not None:
        projection = min(observation['max_capacity_cm'], projection)
    if not math.isfinite(slope) or not math.isfinite(projection):
        result['reason'] = 'unstable_numeric_result'
        return result
    result.update(trend_cm_per_min=round(slope, 3), projection_cm=round(projection, 1), projected_status=level_status(projection), confidence='limited')
    return result
