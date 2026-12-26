"""SQLite telemetry store. Observation history is partitioned by source."""
import json
import sqlite3
import threading
from pathlib import Path
from typing import Any


class TelemetryStore:
    def __init__(self, path: str):
        self.path = path
        self.lock = threading.RLock()
        if path != ":memory:":
            Path(path).resolve().parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(path, check_same_thread=False, timeout=5)
        self.conn.row_factory = sqlite3.Row
        with self.conn:
            self.conn.execute("PRAGMA journal_mode=WAL")
            self.conn.execute("PRAGMA busy_timeout=5000")
            self.conn.execute("""
                CREATE TABLE IF NOT EXISTS telemetry (
                    sensor_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    timestamp REAL NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY(sensor_id, source, timestamp)
                )
            """)
            self.conn.execute("""
                CREATE TABLE IF NOT EXISTS latest_telemetry (
                    sensor_id TEXT NOT NULL,
                    source TEXT NOT NULL,
                    timestamp REAL NOT NULL,
                    payload TEXT NOT NULL,
                    PRIMARY KEY(sensor_id, source)
                )
            """)
            # Backfill when opening a database created before the latest index.
            self.conn.execute("""
                INSERT OR IGNORE INTO latest_telemetry(sensor_id, source, timestamp, payload)
                SELECT sensor_id, source, timestamp, payload FROM (
                    SELECT sensor_id, source, timestamp, payload, row_number() OVER (
                        PARTITION BY sensor_id, source ORDER BY timestamp DESC
                    ) AS rn FROM telemetry
                ) WHERE rn=1
            """)

    def save(self, observation: dict[str, Any]) -> bool:
        with self.lock, self.conn:
            cur = self.conn.execute(
                "INSERT OR IGNORE INTO telemetry(sensor_id, source, timestamp, payload) VALUES (?, ?, ?, ?)",
                (observation["sensor_id"], observation["source"], observation["timestamp"], json.dumps(observation, allow_nan=False)),
            )
            if cur.rowcount == 1:
                self.conn.execute("""
                    INSERT INTO latest_telemetry(sensor_id, source, timestamp, payload) VALUES (?, ?, ?, ?)
                    ON CONFLICT(sensor_id, source) DO UPDATE SET timestamp=excluded.timestamp, payload=excluded.payload
                    WHERE excluded.timestamp > latest_telemetry.timestamp
                """, (observation["sensor_id"], observation["source"], observation["timestamp"], json.dumps(observation, allow_nan=False)))
                return True
            return False

    def latest(self, sensor_id: str | None = None) -> dict[str, dict[str, Any]]:
        # Never allow synthetic input to overwrite a known physical stream, even if the real stream is stale.
        filter_clause = "WHERE sensor_id=?" if sensor_id is not None else ""
        args = (sensor_id,) if sensor_id is not None else ()
        query = f"""
        SELECT sensor_id, payload FROM (
          SELECT sensor_id, payload, row_number() OVER (
            PARTITION BY sensor_id
            ORDER BY CASE source WHEN 'live' THEN 0 WHEN 'unknown' THEN 1 WHEN 'simulated' THEN 2 ELSE 3 END, timestamp DESC
          ) AS rn
          FROM latest_telemetry {filter_clause}
        ) WHERE rn=1
        """
        with self.lock:
            rows = self.conn.execute(query, args).fetchall()
        return {row["sensor_id"]: json.loads(row["payload"]) for row in rows}

    def history(self, sensor_id: str, source: str, limit: int = 100, since: float | None = None, until: float | None = None) -> list[dict[str, Any]]:
        sql = "SELECT payload FROM telemetry WHERE sensor_id=? AND source=?"
        args: list[Any] = [sensor_id, source]
        if since is not None:
            sql += " AND timestamp>=?"
            args.append(since)
        if until is not None:
            sql += " AND timestamp<=?"
            args.append(until)
        sql += " ORDER BY timestamp DESC LIMIT ?"
        args.append(limit)
        with self.lock:
            rows = self.conn.execute(sql, args).fetchall()
        return [json.loads(row["payload"]) for row in reversed(rows)]

    def close(self):
        with self.lock:
            self.conn.close()
