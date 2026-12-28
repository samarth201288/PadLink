"""PadLink receiver - runs on the Windows PC.

* Serves the mobile controller web app (``server/web``).
* Receives controller state from the phone over a WebSocket (Wi-Fi or
  Bluetooth PAN/tethering) and feeds it into a virtual Xbox 360 controller
  (or the keyboard fallback).

Usage:  .venv\\Scripts\\python.exe server\\server.py
"""
from __future__ import annotations

import argparse
import asyncio
import itertools
import json
import logging
import os
import socket
import sys
import threading
import time
from pathlib import Path
from typing import Any

from aiohttp import WSMsgType, web

SERVER_DIR = Path(__file__).resolve().parent
sys.path.insert(0, str(SERVER_DIR))

import backends  # noqa: E402
from backends import NEUTRAL, Report, parse_report, radial_deadzone, report_to_dict  # noqa: E402

VERSION = "1.0.0"
ROOT = SERVER_DIR.parent
WEB_DIR = SERVER_DIR / "web"
CONFIG_PATH = ROOT / "config.json"

DEFAULT_CONFIG: dict[str, Any] = {
    "port": 8765,
    "backend": "auto",  # auto | gamepad | keyboard
    "deadzone": 0.08,
    "trigger_deadzone": 0.02,
    "input_timeout_seconds": 0.8,
    "mouse_sensitivity": 1100,
    "keyboard": dict(backends.DEFAULT_KEYBOARD_MAP),
}

log = logging.getLogger("padlink")


# ---------------------------------------------------------------------------
# Config
# ---------------------------------------------------------------------------
def load_config() -> dict[str, Any]:
    cfg: dict[str, Any] = json.loads(json.dumps(DEFAULT_CONFIG))  # deep copy
    if CONFIG_PATH.exists():
        try:
            user = json.loads(CONFIG_PATH.read_text(encoding="utf-8"))
            if isinstance(user, dict):
                kb = user.pop("keyboard", None)
                cfg.update(user)
                if isinstance(kb, dict):
                    cfg["keyboard"].update(kb)
        except Exception as exc:
            print(f"[!] config.json could not be read ({exc}); using defaults.")
    else:
        try:
            CONFIG_PATH.write_text(json.dumps(cfg, indent=4) + "\n", encoding="utf-8")
        except OSError:
            pass

    try:
        cfg["port"] = int(cfg.get("port", 8765))
    except (TypeError, ValueError):
        cfg["port"] = 8765
    for key, lo, hi, fallback in (
        ("deadzone", 0.0, 0.6, 0.08),
        ("trigger_deadzone", 0.0, 0.5, 0.02),
        ("input_timeout_seconds", 0.2, 10.0, 0.8),
        ("mouse_sensitivity", 100.0, 10000.0, 1100.0),
    ):
        try:
            value = float(cfg.get(key, fallback))
            if not (lo <= value <= hi):
                value = fallback
        except (TypeError, ValueError):
            value = fallback
        cfg[key] = value
    if not isinstance(cfg.get("keyboard"), dict):
        cfg["keyboard"] = dict(backends.DEFAULT_KEYBOARD_MAP)
    return cfg


# ---------------------------------------------------------------------------
# Input pump: WebSocket state -> backend
# ---------------------------------------------------------------------------
class Receiver:
    """Thread-safe bridge between the WebSocket server and the input backend."""

    TICK = 0.008  # 125 Hz

    def __init__(self, backend: Any, config: dict[str, Any]) -> None:
        self.backend = backend
        self.deadzone = float(config["deadzone"])
        self.trigger_deadzone = float(config["trigger_deadzone"])
        self.timeout = float(config["input_timeout_seconds"])

        self._lock = threading.Lock()
        self._client_id: int | None = None
        self._raw: Report = NEUTRAL
        self._last_rx = 0.0
        self._timeout_logged = False
        self._applied: Report | None = None
        self._messages = 0

        self._stop_event = threading.Event()
        self._thread = threading.Thread(target=self._run, name="padlink-input", daemon=True)

    # -- lifecycle ---------------------------------------------------------
    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        self._thread.join(timeout=1.5)
        try:
            self.backend.close()
        except Exception:
            pass

    # -- called from the asyncio/WebSocket thread ---------------------------
    @property
    def active_client(self) -> int | None:
        with self._lock:
            return self._client_id

    def update(self, client_id: int, report: Report) -> tuple[bool, int | None]:
        """Accept a state snapshot.  Returns ``(took_control, previous_client)``."""
        with self._lock:
            previous = self._client_id
            took = client_id != previous
            self._client_id = client_id
            self._raw = report
            self._last_rx = time.monotonic()
            self._timeout_logged = False
            self._messages += 1
            return took, previous

    def release(self, client_id: int) -> bool:
        """Drop a client on disconnect.  Returns True if it was in control."""
        with self._lock:
            if self._client_id != client_id:
                return False
            self._client_id = None
            self._raw = NEUTRAL
            self._last_rx = 0.0
            return True

    def snapshot(self) -> dict[str, Any]:
        with self._lock:
            active = self._client_id is not None
            effective = self._process(self._raw) if active else NEUTRAL
            return {
                "backend": self.backend.kind,
                "backend_label": self.backend.label,
                "version": VERSION,
                "active_client": self._client_id,
                "messages": self._messages,
                "input": report_to_dict(effective),
            }

    # -- input pump ---------------------------------------------------------
    def _process(self, raw: Report) -> Report:
        lx, ly = radial_deadzone(raw.ls[0], raw.ls[1], self.deadzone)
        rx, ry = radial_deadzone(raw.rs[0], raw.rs[1], self.deadzone)
        lt = 0.0 if raw.lt < self.trigger_deadzone else raw.lt
        rt = 0.0 if raw.rt < self.trigger_deadzone else raw.rt
        return Report((lx, ly), (rx, ry), lt, rt, raw.buttons, raw.dpad)

    def _run(self) -> None:
        previous_t = time.perf_counter()
        while not self._stop_event.is_set():
            tick_start = time.perf_counter()
            with self._lock:
                active = self._client_id is not None
                raw = self._raw
                if active and self._last_rx and (time.monotonic() - self._last_rx) > self.timeout:
                    # Phone went silent (Wi-Fi hiccup, screen locked...) - release
                    # everything so keys/buttons never get stuck.
                    raw = NEUTRAL
                    self._raw = NEUTRAL
                    if not self._timeout_logged:
                        self._timeout_logged = True
                        log.warning("No input from phone for %.1fs - releasing all controls.", self.timeout)

            target = self._process(raw) if active else NEUTRAL
            dt = max(0.0, min(0.05, tick_start - previous_t))
            previous_t = tick_start

            if target != self._applied:
                try:
                    self.backend.apply(target, dt)
                except Exception:
                    log.exception("Input backend failed to apply controller state")
                self._applied = target
            try:
                self.backend.tick(target, dt)
            except Exception:
                log.exception("Input backend tick failed")

            remaining = self.TICK - (time.perf_counter() - tick_start)
            if remaining > 0:
                self._stop_event.wait(remaining)


# ---------------------------------------------------------------------------
# Game feed: live controller state for the built-in Taddow Clash game
# ---------------------------------------------------------------------------
class GameHub:
    """Fans phone input out to browser game pages (``/ws/game``).

    Player 1 is whichever phone controls the normal PadLink receiver.
    Player 2 is an optional second phone connected to ``/ws/pad2``.
    Nothing here changes how the normal receiver or backends work.
    """

    # Broadcasts are event-driven (sent the instant a phone frame arrives) with
    # a 120 Hz idle poll as a safety net, so game input adds almost no latency.
    RATE = 1.0 / 120.0
    HEARTBEAT = 0.25

    def __init__(self, receiver: Receiver, clients_getter: Any) -> None:
        self.receiver = receiver
        self._clients = clients_getter
        self.p2_clients: dict[int, ClientInfo] = {}
        self.deadzone = receiver.deadzone
        self.trigger_deadzone = receiver.trigger_deadzone
        self.timeout = receiver.timeout

        self._lock = threading.Lock()
        self._p2_client: int | None = None
        self._p2_raw: Report = NEUTRAL
        self._p2_last = 0.0

        self.game_sockets: set[web.WebSocketResponse] = set()
        self._task: asyncio.Task | None = None
        self._last_key = ""
        self._last_sent = 0.0
        self._seq = 0
        self._empty = report_to_dict(NEUTRAL)
        self._wake: asyncio.Event | None = None

    # -- lifecycle ---------------------------------------------------------
    def start(self) -> None:
        if self._task is None or self._task.done():
            self._wake = asyncio.Event()
            self._task = asyncio.get_running_loop().create_task(self._broadcast_loop())

    def notify(self) -> None:
        """Wake the broadcaster so fresh phone input reaches game pages immediately."""
        ev = self._wake
        if ev is not None:
            ev.set()

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
            self._task = None
        for ws in list(self.game_sockets):
            try:
                await ws.close()
            except Exception:
                pass
        self.game_sockets.clear()

    # -- Player 2 slot (second phone) ---------------------------------------
    @property
    def p2_client(self) -> int | None:
        with self._lock:
            return self._p2_client

    def update_p2(self, cid: int, report: Report) -> tuple[bool, int | None]:
        with self._lock:
            previous = self._p2_client
            took = cid != previous
            self._p2_client = cid
            self._p2_raw = report
            self._p2_last = time.monotonic()
        self.notify()
        return took, previous

    def release_p2(self, cid: int) -> bool:
        with self._lock:
            if self._p2_client != cid:
                return False
            self._p2_client = None
            self._p2_raw = NEUTRAL
            self._p2_last = 0.0
        self.notify()
        return True

    def _p2_payload(self, now: float) -> dict[str, Any]:
        with self._lock:
            cid = self._p2_client
            raw = self._p2_raw
            last = self._p2_last
        if cid is None or (now - last) > self.timeout:
            return {"on": False, "name": "", **self._empty}
        lx, ly = radial_deadzone(raw.ls[0], raw.ls[1], self.deadzone)
        rx, ry = radial_deadzone(raw.rs[0], raw.rs[1], self.deadzone)
        lt = 0.0 if raw.lt < self.trigger_deadzone else raw.lt
        rt = 0.0 if raw.rt < self.trigger_deadzone else raw.rt
        effective = Report((lx, ly), (rx, ry), lt, rt, raw.buttons, raw.dpad)
        client = self.p2_clients.get(cid)
        return {
            "on": True,
            "name": client.name if client is not None else "Player 2",
            **report_to_dict(effective),
        }

    def payload(self) -> dict[str, Any]:
        snap = self.receiver.snapshot()
        cid = snap["active_client"]
        client = self._clients().get(cid) if cid is not None else None
        p1 = {
            "on": cid is not None,
            "name": (client.name if client is not None else ""),
            **snap["input"],
        }
        p2 = self._p2_payload(time.monotonic())
        return {"t": "in", "p1": p1, "p2": p2}

    async def rumble(self, player: int, ms: int) -> None:
        """Vibrate the phone that is currently controlling *player*."""
        if ms <= 0:
            return
        if player == 2:
            with self._lock:
                client = self.p2_clients.get(self._p2_client) if self._p2_client is not None else None
        else:
            cid = self.receiver.active_client
            client = self._clients().get(cid) if cid is not None else None
        if client is None:
            return
        try:
            await client.ws.send_json({"t": "vibrate", "ms": ms})
        except Exception:
            pass

    async def _broadcast_loop(self) -> None:
        wake = self._wake
        while True:
            # Sleep until a phone frame arrives (instant forward) or the idle poll ticks.
            if wake is not None:
                try:
                    await asyncio.wait_for(wake.wait(), timeout=self.RATE)
                except asyncio.TimeoutError:
                    pass
                wake.clear()
            else:
                await asyncio.sleep(self.RATE)
            try:
                if not self.game_sockets:
                    continue
                payload = self.payload()
                key = json.dumps(payload, sort_keys=True)
                now = time.monotonic()
                if key == self._last_key and (now - self._last_sent) < self.HEARTBEAT:
                    continue
                self._last_key = key
                self._last_sent = now
                self._seq += 1
                payload["seq"] = self._seq
                data = json.dumps(payload)
                for sock in list(self.game_sockets):
                    try:
                        await sock.send_str(data)
                    except Exception:
                        self.game_sockets.discard(sock)
            except asyncio.CancelledError:
                raise
            except Exception:
                log.exception("Game feed broadcast failed")


# ---------------------------------------------------------------------------
# Network helpers
# ---------------------------------------------------------------------------
def primary_ip() -> str | None:
    """IP of the interface Windows would use for internet traffic."""
    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("8.8.8.8", 80))
            ip = sock.getsockname()[0]
            if ip and not ip.startswith("127."):
                return ip
        finally:
            sock.close()
    except OSError:
        pass
    return None


def list_ipv4() -> list[tuple[str, str]]:
    """Every usable IPv4 address as ``(adapter_name, ip)``."""
    entries: list[tuple[str, str]] = []
    try:
        import psutil

        for name, addrs in psutil.net_if_addrs().items():
            for addr in addrs:
                if addr.family == socket.AF_INET and addr.address:
                    ip = addr.address
                    if not ip.startswith(("127.", "169.254.")):
                        entries.append((name, ip))
    except Exception:
        try:
            for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
                ip = info[4][0]
                if not ip.startswith(("127.", "169.254.")):
                    entries.append(("Network", ip))
        except OSError:
            pass

    seen: set[tuple[str, str]] = set()
    result: list[tuple[str, str]] = []
    for name, ip in entries:
        if (name, ip) not in seen:
            seen.add((name, ip))
            result.append((name, ip))
    return result


def _ansi_enabled() -> bool:
    if not sys.stdout.isatty():
        return False
    if os.name == "nt":
        try:
            import ctypes

            kernel32 = ctypes.windll.kernel32
            handle = kernel32.GetStdHandle(-11)
            mode = ctypes.c_uint32()
            if kernel32.GetConsoleMode(handle, ctypes.byref(mode)):
                kernel32.SetConsoleMode(handle, mode.value | 0x0004)
                return True
        except Exception:
            return False
    return True


def print_qr(url: str, indent: str = "    ") -> None:
    """Print a scannable QR code for *url* into the console."""
    try:
        import qrcode
    except Exception:
        return
    try:
        qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=2, box_size=1)
        qr.add_data(url)
        qr.make(fit=True)
        matrix = qr.get_matrix()
    except Exception:
        return

    ansi = _ansi_enabled()
    block = "██"
    try:
        block.encode(sys.stdout.encoding or "ascii")
    except Exception:
        block = "##"
    lines: list[str] = []
    for row in matrix:
        if ansi:
            line = indent + "".join("\x1b[40m  " if dark else "\x1b[47m  " for dark in row) + "\x1b[0m"
        else:
            # No colour support: draw an inverted QR (light modules as blocks).
            line = indent + "".join("  " if dark else block for dark in row)
        lines.append(line)
    print("\n".join(lines), flush=True)


def qr_svg(data: str) -> str | None:
    """Return a compact SVG QR code for *data* (None if the qrcode package is missing)."""
    try:
        import qrcode
    except Exception:
        return None
    try:
        qr = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, border=2, box_size=1)
        qr.add_data(data)
        qr.make(fit=True)
        matrix = qr.get_matrix()
    except Exception:
        return None
    n = len(matrix)
    parts: list[str] = []
    for y, row in enumerate(matrix):
        x = 0
        while x < n:
            if row[x]:
                x0 = x
                while x < n and row[x]:
                    x += 1
                parts.append(f"M{x0},{y}h{x - x0}v1h-{x - x0}z")
            else:
                x += 1
    # light modules on a warm paper tone, dark modules in arena ink — high contrast for phone cameras
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {n} {n}" shape-rendering="crispEdges">'
        f'<rect width="{n}" height="{n}" fill="#f6f1e6"/>'
        f'<path d="{"".join(parts)}" fill="#05070d"/></svg>'
    )


def port_available(port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        try:
            sock.bind(("0.0.0.0", port))
            return True
        except OSError:
            return False


def pick_port(preferred: int) -> int:
    for port in range(preferred, preferred + 20):
        if port_available(port):
            return port
    return preferred


def print_banner(
    backend: Any,
    notes: list[str],
    port: int,
    show_qr: bool = True,
    fallback_mode: bool = False,
) -> None:
    line = "=" * 66
    print()
    print(line)
    print(f"  PadLink {VERSION}  -  use your phone as a PC game controller")
    print(line)
    print(f"  Input backend : {backend.label}")
    for note in notes:
        print(f"    ! {note}")
    if fallback_mode:
        print("    ! No controller driver: keyboard + mouse keys are sent to Windows instead.")
    print(f"  Port          : {port} (TCP)")

    ips = list_ipv4()
    primary = primary_ip()
    chosen: tuple[str, str] | None = None
    for name, ip in ips:
        if ip == primary:
            chosen = (name, ip)
            break
    if chosen is None and ips:
        chosen = ips[0]

    print()
    if chosen:
        url = f"http://{chosen[1]}:{port}"
        print("  On your phone (same Wi-Fi as this PC) open:")
        print()
        print(f"      {url}      [{chosen[0]}]")
        print()
        if show_qr:
            print("  Scan with your phone camera:")
            print()
            print_qr(url)
            print()
    else:
        print("  No network address found - connect this PC to Wi-Fi first.")
        print()

    others = [(n, ip) for n, ip in ips if chosen is None or ip != chosen[1]]
    if others:
        print("  Other addresses (Bluetooth tethering / hotspot / VPN):")
        for name, ip in others:
            tag = ""
            low = name.lower()
            if "bluetooth" in low:
                tag = "   <- Bluetooth PAN"
            elif ip.startswith("192.168.137."):
                tag = "   <- Mobile hotspot"
            print(f"      http://{ip}:{port}      [{name}]{tag}")
        print()

    print("  Keep this window open while playing.  Press Ctrl+C to stop.")
    print(line)
    print(flush=True)


# ---------------------------------------------------------------------------
# WebSocket / HTTP handlers
# ---------------------------------------------------------------------------
class ClientInfo:
    __slots__ = ("id", "ws", "name", "skin", "connected_at")

    def __init__(self, cid: int, ws: web.WebSocketResponse) -> None:
        self.id = cid
        self.ws = ws
        self.name = "Phone"
        self.skin = "xbox"
        self.connected_at = time.time()


@web.middleware
async def cache_middleware(request: web.Request, handler):
    response = await handler(request)
    if not request.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


async def index(request: web.Request) -> web.StreamResponse:
    return web.FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-store"})


async def pad_page(request: web.Request) -> web.StreamResponse:
    """Same mobile controller UI, opened as Player 2 (``/pad2``)."""
    return web.FileResponse(WEB_DIR / "index.html", headers={"Cache-Control": "no-store"})


async def game_page(request: web.Request) -> web.StreamResponse:
    return web.FileResponse(WEB_DIR / "game" / "index.html", headers={"Cache-Control": "no-store"})


async def api_game_info(request: web.Request) -> web.Response:
    """Phone URLs for the game lobby (LAN address first)."""
    port = request.url.port or 8765
    ips = list_ipv4()
    primary = primary_ip()
    ordered = sorted(ips, key=lambda item: 0 if item[1] == primary else 1)
    urls = [f"http://{ip}:{port}" for _, ip in ordered]
    if not urls:
        urls = [f"http://{request.host}"]
    return web.json_response(
        {
            "port": port,
            "ips": [ip for _, ip in ordered],
            "urls": urls,
            "pad2_urls": [u + "/pad2" for u in urls],
            "game_urls": [u + "/game" for u in urls],
        }
    )


async def api_game_qr(request: web.Request) -> web.Response:
    """SVG QR code for a phone-controller URL, shown in the Taddow Clash lobby."""
    data = (request.query.get("u") or "").strip()
    if not data or len(data) > 200 or any(ord(ch) < 32 for ch in data):
        raise web.HTTPBadRequest(text="missing or invalid url")
    svg = qr_svg(data)
    if svg is None:
        raise web.HTTPServiceUnavailable(text="qr generator unavailable")
    return web.Response(text=svg, content_type="image/svg+xml", headers={"Cache-Control": "public, max-age=3600"})


async def api_status(request: web.Request) -> web.Response:
    app = request.app
    receiver: Receiver = app["receiver"]
    snap = receiver.snapshot()
    snap["clients"] = [
        {"id": c.id, "name": c.name, "skin": c.skin} for c in app["clients"].values()
    ]
    return web.json_response(snap)


async def ws_handler(request: web.Request) -> web.WebSocketResponse:
    app = request.app
    receiver: Receiver = app["receiver"]
    clients: dict[int, ClientInfo] = app["clients"]
    hub: GameHub = app["hub"]

    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=16 * 1024)
    await ws.prepare(request)

    cid = next(app["next_client_id"])
    client = ClientInfo(cid, ws)
    clients[cid] = client
    peer = request.remote or "?"
    log.info("Device connected from %s (socket #%d)", peer, cid)

    try:
        await ws.send_json(
            {
                "t": "welcome",
                "version": VERSION,
                "backend": receiver.backend.kind,
                "backend_label": receiver.backend.label,
            }
        )
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                try:
                    data = json.loads(msg.data)
                except (ValueError, TypeError):
                    continue
                if not isinstance(data, dict):
                    continue

                kind = data.get("t")
                if kind == "hello":
                    name = str(data.get("name") or "Phone")[:40].strip() or "Phone"
                    skin = "playstation" if str(data.get("skin", "")).lower() in ("ps", "playstation") else "xbox"
                    client.name = name
                    client.skin = skin
                    log.info("  %s (%s) ready - %s layout", name, peer, skin)
                elif kind in ("s", "state"):
                    # A phone only takes control away from another phone when
                    # it explicitly claims it (user touched a control, or the
                    # page just connected).  State frames that were already in
                    # flight from a phone that has just been replaced arrive
                    # without the flag and are ignored, so control cannot
                    # bounce back and forth between two phones.
                    claim = bool(data.get("claim"))
                    current = receiver.active_client
                    if current is not None and current != cid and not claim:
                        continue
                    report = parse_report(data)
                    took, previous = receiver.update(cid, report)
                    hub.notify()
                    if took:
                        log.info("%s is now controlling the PC.", client.name)
                        if previous is not None and previous != cid and previous in clients:
                            old = clients[previous]
                            try:
                                await old.ws.send_json({"t": "replaced"})
                            except Exception:
                                pass
                elif kind == "ping":
                    await ws.send_json({"t": "pong", "id": data.get("id"), "ts": data.get("ts")})
            elif msg.type == WSMsgType.ERROR:
                break
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        clients.pop(cid, None)
        was_controlling = receiver.release(cid)
        hub.notify()
        if not ws.closed:
            try:
                await ws.close()
            except Exception:
                pass
        log.info(
            "Device disconnected: %s (%s)%s",
            client.name,
            peer,
            " - controls released" if was_controlling else "",
        )
    return ws


async def pad2_ws_handler(request: web.Request) -> web.WebSocketResponse:
    """Second phone used as Player 2 in the built-in game."""
    app = request.app
    hub: GameHub = app["hub"]
    clients: dict[int, ClientInfo] = app["pad2_clients"]

    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=16 * 1024)
    await ws.prepare(request)

    cid = next(app["next_client_id"])
    client = ClientInfo(cid, ws)
    clients[cid] = client
    peer = request.remote or "?"
    log.info("Player 2 device connected from %s (socket #%d)", peer, cid)

    try:
        await ws.send_json(
            {
                "t": "welcome",
                "version": VERSION,
                "slot": 2,
                "backend": hub.receiver.backend.kind,
                "backend_label": hub.receiver.backend.label,
            }
        )
        async for msg in ws:
            if msg.type == WSMsgType.TEXT:
                try:
                    data = json.loads(msg.data)
                except (ValueError, TypeError):
                    continue
                if not isinstance(data, dict):
                    continue
                kind = data.get("t")
                if kind == "hello":
                    name = str(data.get("name") or "Phone 2")[:40].strip() or "Phone 2"
                    skin = "playstation" if str(data.get("skin", "")).lower() in ("ps", "playstation") else "xbox"
                    client.name = name
                    client.skin = skin
                    log.info("  P2 %s (%s) ready - %s layout", name, peer, skin)
                elif kind in ("s", "state"):
                    claim = bool(data.get("claim"))
                    current = hub.p2_client
                    if current is not None and current != cid and not claim:
                        continue
                    report = parse_report(data)
                    took, previous = hub.update_p2(cid, report)
                    if took:
                        log.info("%s is now Player 2 in the game.", client.name)
                        if previous is not None and previous != cid and previous in clients:
                            old = clients[previous]
                            try:
                                await old.ws.send_json({"t": "replaced"})
                            except Exception:
                                pass
                elif kind == "ping":
                    await ws.send_json({"t": "pong", "id": data.get("id"), "ts": data.get("ts")})
            elif msg.type == WSMsgType.ERROR:
                break
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        clients.pop(cid, None)
        was_p2 = hub.release_p2(cid)
        if not ws.closed:
            try:
                await ws.close()
            except Exception:
                pass
        log.info(
            "Player 2 device disconnected: %s (%s)%s",
            client.name,
            peer,
            " - slot released" if was_p2 else "",
        )
    return ws


async def game_ws_handler(request: web.Request) -> web.WebSocketResponse:
    """Browser game pages subscribe here to the live phone input feed."""
    hub: GameHub = request.app["hub"]
    ws = web.WebSocketResponse(heartbeat=20, max_msg_size=16 * 1024)
    await ws.prepare(request)
    hub.game_sockets.add(ws)
    try:
        async for msg in ws:
            if msg.type != WSMsgType.TEXT:
                if msg.type == WSMsgType.ERROR:
                    break
                continue
            try:
                data = json.loads(msg.data)
            except (ValueError, TypeError):
                continue
            if not isinstance(data, dict):
                continue
            if data.get("t") == "rumble":
                try:
                    player = 2 if int(data.get("p", 1)) == 2 else 1
                    ms = int(data.get("ms", 35))
                except (TypeError, ValueError):
                    continue
                await hub.rumble(player, max(0, min(160, ms)))
    except (asyncio.CancelledError, ConnectionResetError):
        pass
    finally:
        hub.game_sockets.discard(ws)
        if not ws.closed:
            try:
                await ws.close()
            except Exception:
                pass
    return ws


async def _start_game_hub(app: web.Application) -> None:
    app["hub"].start()


async def _stop_game_hub(app: web.Application) -> None:
    await app["hub"].stop()


def make_app(receiver: Receiver) -> web.Application:
    app = web.Application(middlewares=[cache_middleware])
    app["receiver"] = receiver
    app["clients"] = {}
    app["next_client_id"] = itertools.count(1)
    pad2_clients: dict[int, ClientInfo] = {}
    app["pad2_clients"] = pad2_clients
    hub = GameHub(receiver, lambda: app["clients"])
    hub.p2_clients = pad2_clients
    app["hub"] = hub
    app.router.add_get("/", index)
    app.router.add_get("/pad2", pad_page)
    app.router.add_get("/game", game_page)
    app.router.add_get("/game/", game_page)
    app.router.add_get("/ws", ws_handler)
    app.router.add_get("/ws/pad2", pad2_ws_handler)
    app.router.add_get("/ws/game", game_ws_handler)
    app.router.add_get("/api/status", api_status)
    app.router.add_get("/api/game/info", api_game_info)
    app.router.add_get("/api/game/qr.svg", api_game_qr)
    app.router.add_get("/favicon.ico", lambda request: web.Response(status=204))
    assets = WEB_DIR / "assets"
    if assets.is_dir():
        app.router.add_static("/assets", assets, name="assets")
    game_dir = WEB_DIR / "game"
    if game_dir.is_dir():
        app.router.add_static("/game-assets", game_dir, name="game_assets")
    app.on_startup.append(_start_game_hub)
    app.on_shutdown.append(_stop_game_hub)
    return app


# ---------------------------------------------------------------------------
def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="PadLink receiver (runs on the PC)")
    parser.add_argument("--port", type=int, default=None, help="override the HTTP/WebSocket port")
    parser.add_argument("--backend", choices=["auto", "gamepad", "keyboard"], default=None)
    parser.add_argument("--no-qr", action="store_true", help="do not print the QR code")
    args = parser.parse_args(argv)

    try:
        sys.stdout.reconfigure(errors="replace")
    except Exception:
        pass

    logging.basicConfig(
        level=logging.INFO,
        format="  %(asctime)s  %(message)s",
        datefmt="%H:%M:%S",
    )

    config = load_config()
    if args.port:
        config["port"] = args.port
    if args.backend:
        config["backend"] = args.backend

    backend, notes = backends.create_backend(config)
    receiver = Receiver(backend, config)
    port = pick_port(config["port"])
    if port != config["port"]:
        print(f"  Port {config['port']} is busy, using {port} instead.")

    app = make_app(receiver)
    receiver.start()
    print_banner(backend, notes, port, show_qr=not args.no_qr, fallback_mode=(backend.kind != "gamepad"))
    try:
        web.run_app(app, host="0.0.0.0", port=port, print=None, access_log=None)
    except KeyboardInterrupt:
        pass
    finally:
        receiver.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
