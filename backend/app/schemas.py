"""Schemas for DrainWatch measurements and commands. Missing measurements stay null."""
from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


def unix_now() -> float:
    return datetime.now(timezone.utc).timestamp()


class SensorTelemetry(BaseModel):
    # Permit extra fields from older firmware without storing unvalidated data.
    model_config = ConfigDict(extra="ignore", allow_inf_nan=False)
    sensor_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
    location: str | None = Field(default=None, max_length=160)
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)
    distance_cm: float = Field(ge=0, le=10000)
    water_level_cm: float = Field(ge=0, le=10000)
    max_capacity_cm: float | None = Field(default=None, gt=0, le=10000)
    flow_rate_m3h: float | None = Field(default=None, ge=0)
    temperature_c: float | None = Field(default=None, ge=-20, le=100)
    ph: float | None = Field(default=None, ge=0, le=14)
    turbidity_ntu: float | None = Field(default=None, ge=0)
    # The device declares its source; transport and validation alone do not authenticate a physical measurement.
    source: Literal["live", "simulated", "test", "unknown"] = "unknown"
    # Optional because ESP32 often has no synchronized RTC. Server records receipt time separately.
    timestamp: float | None = Field(default=None, gt=0)

    @model_validator(mode="after")
    def check_geometry(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("latitude and longitude must both be supplied or omitted")
        if self.max_capacity_cm is not None:
            if self.water_level_cm > self.max_capacity_cm + 0.2:
                raise ValueError("water_level_cm exceeds max_capacity_cm")
            if self.distance_cm > self.max_capacity_cm + 0.2:
                raise ValueError("distance_cm exceeds max_capacity_cm")
            if abs(self.distance_cm + self.water_level_cm - self.max_capacity_cm) > 2:
                raise ValueError("distance_cm + water_level_cm inconsistent with max_capacity_cm")
        return self

    @field_validator("timestamp")
    @classmethod
    def check_timestamp(cls, value):
        if value is not None and value > unix_now() + 300:
            raise ValueError("timestamp is more than five minutes in the future")
        return value


class DetectionItem(BaseModel):
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)
    class_name: str = Field(min_length=1, max_length=100)
    confidence: float = Field(ge=0, le=1)
    bbox: list[float] = Field(min_length=4, max_length=4)


class CVTelemetry(BaseModel):
    # New worker provenance (model_mode, ROI, metric validation) must survive the relay.
    model_config = ConfigDict(extra="allow", allow_inf_nan=False)
    camera_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
    timestamp: float = Field(default_factory=unix_now, gt=0)
    fps: float = Field(ge=0, le=240)
    blockage_percentage: float | None = Field(default=None, ge=0, le=100)
    detections_count: dict[str, int] = Field(default_factory=dict, max_length=100)
    detections: list[DetectionItem] = Field(default_factory=list, max_length=200)
    alert: bool = False
    frame_base64: str | None = Field(default=None, max_length=1_400_000)
    source: str = Field(default="unknown", max_length=64)
    model: str | None = Field(default=None, max_length=200)
    estimate: str | None = Field(default=None, max_length=120)

    @field_validator("frame_base64")
    @classmethod
    def validate_frame(cls, value):
        if value is None:
            return None
        from base64 import b64decode
        from binascii import Error
        try:
            image = b64decode(value, validate=True)
        except (ValueError, Error) as exc:
            raise ValueError("frame_base64 must contain valid Base64") from exc
        if not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
            raise ValueError("frame must contain a complete JPEG")
        return value

    @field_validator("timestamp")
    @classmethod
    def check_timestamp(cls, value):
        if value > unix_now() + 300:
            raise ValueError("timestamp is more than five minutes in the future")
        return value


class PumpControlRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    sensor_id: str = Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9][A-Za-z0-9_-]*$")
    state: Literal["ON", "OFF"]
