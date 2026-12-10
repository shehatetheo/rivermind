"""RiverMind sidecar: a local WebSocket server the Electron app talks to.

Step 1 only knows about windows. Vision, equity and the rest get added here
in later steps.

Messages are JSON.
  app -> sidecar: {"type": "list_windows"}
                  {"type": "track", "id": 1234}
                  {"type": "untrack"}
  sidecar -> app: {"type": "windows", "windows": [...]}
                  {"type": "bounds", "id", "x", "y", "w", "h", "onscreen"}
                  {"type": "gone", "id"}
"""

import asyncio
import json
import sys

from websockets.asyncio.server import broadcast, serve

import windows

HOST = "127.0.0.1"  # local only, never exposed to the network
PORT = 8765
TRACK_HZ = 30

clients = set()
tracked_id = None


async def handle(ws):
    global tracked_id
    clients.add(ws)
    try:
        async for raw in ws:
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            kind = msg.get("type")
            if kind == "list_windows":
                await ws.send(
                    json.dumps({"type": "windows", "windows": windows.list_windows()})
                )
            elif kind == "track":
                tracked_id = int(msg["id"])
            elif kind == "untrack":
                tracked_id = None
    finally:
        clients.discard(ws)


async def track_loop():
    """Poll the tracked window and tell the app whenever it moves."""
    global tracked_id
    last = None
    while True:
        await asyncio.sleep(1 / TRACK_HZ)
        wid = tracked_id
        if wid is None:
            last = None
            continue
        w = windows.get_window(wid)
        if w is None:
            broadcast(clients, json.dumps({"type": "gone", "id": wid}))
            tracked_id = None
            last = None
            continue
        state = (wid, w["x"], w["y"], w["w"], w["h"], w["onscreen"])
        if state != last:
            last = state
            broadcast(
                clients,
                json.dumps(
                    {
                        "type": "bounds",
                        "id": wid,
                        "x": w["x"],
                        "y": w["y"],
                        "w": w["w"],
                        "h": w["h"],
                        "onscreen": w["onscreen"],
                    }
                ),
            )


async def main():
    async with serve(handle, HOST, PORT):
        print(f"sidecar listening on ws://{HOST}:{PORT}", flush=True)
        await track_loop()


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except KeyboardInterrupt:
        sys.exit(0)
