"""Bounded concurrent WebSocket relay. A slow client cannot stall all subscribers."""
import asyncio
import json
import logging
from typing import Any
from fastapi import WebSocket

logger = logging.getLogger('DrainWatch.WS')


class WebSocketManager:
    def __init__(self):
        self.active_channels: dict[str, set[WebSocket]] = {'telemetry': set(), 'video_feed': set(), 'alerts': set()}
        self._send_locks: dict[WebSocket, asyncio.Lock] = {}

    async def connect(self, websocket: WebSocket, channel: str = 'telemetry', initial_message: dict | None = None):
        await websocket.accept()
        # Initial snapshot must precede any broadcast for a new client.
        if initial_message is not None:
            await asyncio.wait_for(websocket.send_json(initial_message), timeout=3)
        self._send_locks[websocket] = asyncio.Lock()
        self.active_channels.setdefault(channel, set()).add(websocket)
        logger.info('WebSocket connected: %s', channel)

    async def disconnect(self, websocket: WebSocket, channel: str = 'telemetry'):
        self.active_channels.get(channel, set()).discard(websocket)
        self._send_locks.pop(websocket, None)

    async def _send(self, websocket: WebSocket, channel: str, text: str | None = None, data: bytes | None = None):
        lock = self._send_locks.get(websocket)
        if lock is None:
            return
        async def send_locked():
            async with lock:
                if data is not None:
                    await websocket.send_bytes(data)
                else:
                    await websocket.send_text(text or '')
        try:
            await asyncio.wait_for(send_locked(), timeout=2)
        except Exception:
            await self.disconnect(websocket, channel)
            try:
                await asyncio.wait_for(websocket.close(code=1011), timeout=1)
            except Exception:
                pass

    async def broadcast_json(self, channel: str, message: dict[str, Any]):
        text = json.dumps(message, allow_nan=False)
        subscribers = tuple(self.active_channels.get(channel, ()))
        await asyncio.gather(*(self._send(ws, channel, text=text) for ws in subscribers))

    async def broadcast_bytes(self, channel: str, data: bytes):
        subscribers = tuple(self.active_channels.get(channel, ()))
        await asyncio.gather(*(self._send(ws, channel, data=data) for ws in subscribers))


ws_manager = WebSocketManager()
