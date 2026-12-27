"""PadLink input backends.

Convert the normalized controller state received from the phone into real
input on the Windows PC.

* ``GamepadBackend``  - virtual Xbox 360 controller through ViGEmBus.  Every
  XInput game sees a real controller with analog sticks and triggers.
  (Recommended.)
* ``KeyboardBackend`` - fallback that maps the controller onto keyboard keys
  and mouse buttons/movement with ``pydirectinput``.  Works without any
  driver but games must accept synthetic input.
* ``NullBackend``     - does nothing (keeps the server usable for testing).
"""
from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass
from typing import Any

log = logging.getLogger("padlink")

# ---------------------------------------------------------------------------
# Button bit masks.  MUST match server/web/assets/app.js
# ---------------------------------------------------------------------------
BTN_A = 1 << 0
BTN_B = 1 << 1
BTN_X = 1 << 2
BTN_Y = 1 << 3
BTN_LB = 1 << 4
BTN_RB = 1 << 5
BTN_BACK = 1 << 6
BTN_START = 1 << 7
BTN_L3 = 1 << 8
BTN_R3 = 1 << 9
BTN_GUIDE = 1 << 10
BTN_SHARE = 1 << 11
BTN_TOUCHPAD = 1 << 12
BUTTON_MASK_ALL = (1 << 13) - 1

# D-pad bit masks
DPAD_UP = 1 << 0
DPAD_RIGHT = 1 << 1
DPAD_DOWN = 1 << 2
DPAD_LEFT = 1 << 3
DPAD_MASK_ALL = 0x0F


@dataclass(frozen=True)
class Report:
    """One complete controller snapshot in gamepad coordinates.

    Sticks are (x, y) in -1..1 with +y pointing UP.  Triggers are 0..1.
    """

    ls: tuple[float, float] = (0.0, 0.0)
    rs: tuple[float, float] = (0.0, 0.0)
    lt: float = 0.0
    rt: float = 0.0
    buttons: int = 0
    dpad: int = 0


NEUTRAL = Report()


def _axis_pair(value: Any) -> tuple[float, float]:
    try:
        x = float(value[0])
        y = float(value[1])
    except (TypeError, ValueError, IndexError, KeyError):
        return (0.0, 0.0)
    if not (math.isfinite(x) and math.isfinite(y)):
        return (0.0, 0.0)
    return (max(-1.0, min(1.0, x)), max(-1.0, min(1.0, y)))


def _unit_float(value: Any, lo: float = 0.0, hi: float = 1.0, default: float = 0.0) -> float:
    try:
        f = float(value)
    except (TypeError, ValueError):
        return default
    if not math.isfinite(f):
        return default
    return max(lo, min(hi, f))


def parse_report(msg: dict[str, Any]) -> Report:
    """Decode a ``state`` WebSocket message.  Never raises on bad input."""
    buttons = msg.get("b", msg.get("buttons", 0))
    dpad = msg.get("d", msg.get("dpad", 0))
    try:
        buttons = int(buttons) & BUTTON_MASK_ALL
    except (TypeError, ValueError):
        buttons = 0
    try:
        dpad = int(dpad) & DPAD_MASK_ALL
    except (TypeError, ValueError):
        dpad = 0
    return Report(
        ls=_axis_pair(msg.get("ls")),
        rs=_axis_pair(msg.get("rs")),
        lt=_unit_float(msg.get("lt")),
        rt=_unit_float(msg.get("rt")),
        buttons=buttons,
        dpad=dpad,
    )


def report_to_dict(report: Report) -> dict[str, Any]:
    return {
        "ls": [round(report.ls[0], 3), round(report.ls[1], 3)],
        "rs": [round(report.rs[0], 3), round(report.rs[1], 3)],
        "lt": round(report.lt, 3),
        "rt": round(report.rt, 3),
        "buttons": report.buttons,
        "dpad": report.dpad,
    }


def radial_deadzone(x: float, y: float, deadzone: float) -> tuple[float, float]:
    """Circular deadzone that rescales the remaining range to 0..1."""
    magnitude = math.hypot(x, y)
    if magnitude <= deadzone or magnitude == 0.0:
        return (0.0, 0.0)
    scaled = min(1.0, (magnitude - deadzone) / (1.0 - deadzone))
    return (x / magnitude * scaled, y / magnitude * scaled)


# ---------------------------------------------------------------------------
# Virtual Xbox 360 controller (ViGEmBus)
# ---------------------------------------------------------------------------
_VG_BUTTONS: tuple[tuple[str, int], ...] = (
    ("XUSB_GAMEPAD_A", BTN_A),
    ("XUSB_GAMEPAD_B", BTN_B),
    ("XUSB_GAMEPAD_X", BTN_X),
    ("XUSB_GAMEPAD_Y", BTN_Y),
    ("XUSB_GAMEPAD_LEFT_SHOULDER", BTN_LB),
    ("XUSB_GAMEPAD_RIGHT_SHOULDER", BTN_RB),
    # XInput has a single "Back/View" button, so the extra Share / touchpad
    # click buttons are folded into it.
    ("XUSB_GAMEPAD_BACK", BTN_BACK | BTN_SHARE | BTN_TOUCHPAD),
    ("XUSB_GAMEPAD_START", BTN_START),
    ("XUSB_GAMEPAD_LEFT_THUMB", BTN_L3),
    ("XUSB_GAMEPAD_RIGHT_THUMB", BTN_R3),
    # NOTE: the Guide button is handled separately in GamepadBackend.apply().
)

_VG_DPAD: tuple[tuple[str, int], ...] = (
    ("XUSB_GAMEPAD_DPAD_UP", DPAD_UP),
    ("XUSB_GAMEPAD_DPAD_RIGHT", DPAD_RIGHT),
    ("XUSB_GAMEPAD_DPAD_DOWN", DPAD_DOWN),
    ("XUSB_GAMEPAD_DPAD_LEFT", DPAD_LEFT),
)


class GamepadBackend:
    """Presents a virtual Xbox 360 controller to Windows (XInput)."""

    kind = "gamepad"
    label = "Virtual Xbox 360 controller (ViGEmBus)"

    def __init__(self) -> None:
        try:
            import vgamepad as vg
        except Exception as exc:  # pragma: no cover - dependency issue
            raise RuntimeError(f"Python package 'vgamepad' is not available ({exc}).") from exc

        self._vg = vg
        pad = None
        last_exc: Exception | None = None
        # The bus can be briefly unavailable right after boot / driver start,
        # so retry a few times before falling back to the keyboard backend.
        for _attempt in range(3):
            try:
                pad = vg.VX360Gamepad()
                break
            except Exception as exc:
                last_exc = exc
                time.sleep(0.7)
        if pad is None:
            raise RuntimeError(
                "ViGEmBus virtual gamepad driver is not installed (or not running). "
                "Run setup.bat once as administrator to install it."
            ) from last_exc
        self._pad = pad

        # ViGEmBus/XInput ignores an all-zero first report, leaving garbage
        # axis values visible to games until the first real change. A tiny
        # jiggle followed by neutral publishes a clean neutral report now.
        try:
            pad.left_joystick_float(x_value_float=0.02, y_value_float=0.02)
            pad.update()
            pad.left_joystick_float(x_value_float=0.0, y_value_float=0.0)
            pad.right_joystick_float(x_value_float=0.0, y_value_float=0.0)
            pad.left_trigger_float(value_float=0.0)
            pad.right_trigger_float(value_float=0.0)
            pad.update()
        except Exception:
            log.debug("Could not prime the virtual gamepad", exc_info=True)

        self._buttons = [(getattr(vg.XUSB_BUTTON, name), mask) for name, mask in _VG_BUTTONS]
        self._dpad = [(getattr(vg.XUSB_BUTTON, name), mask) for name, mask in _VG_DPAD]
        self._guide_button = getattr(vg.XUSB_BUTTON, "XUSB_GAMEPAD_GUIDE")
        self._pressed: set[int] = set()
        self._dpad_pressed: set[int] = set()

    def apply(self, report: Report, dt: float = 0.0) -> None:
        pad = self._pad
        # ViGEmBus/Windows XInput quirk: a report that carries GUIDE together
        # with other buttons is randomly dropped (XInput then reports no
        # buttons at all), so Guide is only sent while it is the sole button
        # held.  XInput games read Guide through XInputGetKeystroke anyway
        # (its main use on a PC is opening the Xbox Game Bar), so nothing is
        # lost by ignoring Guide during button combos.
        other_buttons = report.buttons & ~BTN_GUIDE
        for button, mask in self._buttons:
            wanted = bool(other_buttons & mask)
            if wanted and button not in self._pressed:
                pad.press_button(button=button)
                self._pressed.add(button)
            elif not wanted and button in self._pressed:
                pad.release_button(button=button)
                self._pressed.discard(button)

        guide = self._guide_button
        want_guide = bool(report.buttons & BTN_GUIDE) and other_buttons == 0
        if want_guide and guide not in self._pressed:
            pad.press_button(button=guide)
            self._pressed.add(guide)
        elif not want_guide and guide in self._pressed:
            pad.release_button(button=guide)
            self._pressed.discard(guide)

        for button, mask in self._dpad:
            wanted = bool(report.dpad & mask)
            if wanted and button not in self._dpad_pressed:
                pad.press_button(button=button)
                self._dpad_pressed.add(button)
            elif not wanted and button in self._dpad_pressed:
                pad.release_button(button=button)
                self._dpad_pressed.discard(button)

        pad.left_joystick_float(x_value_float=report.ls[0], y_value_float=report.ls[1])
        pad.right_joystick_float(x_value_float=report.rs[0], y_value_float=report.rs[1])
        pad.left_trigger_float(value_float=report.lt)
        pad.right_trigger_float(value_float=report.rt)
        pad.update()

    def tick(self, report: Report, dt: float = 0.0) -> None:
        """Continuous work; not needed for ViGEm."""

    def close(self) -> None:
        try:
            self.apply(NEUTRAL)
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Keyboard + mouse fallback
# ---------------------------------------------------------------------------
DEFAULT_KEYBOARD_MAP: dict[str, str] = {
    # Left stick -> WASD (movement)
    "ls_up": "w",
    "ls_down": "s",
    "ls_left": "a",
    "ls_right": "d",
    # Face buttons (FPS-friendly defaults)
    "a": "space",    # jump
    "b": "ctrl",     # crouch
    "x": "r",        # reload
    "y": "e",        # interact
    "lb": "q",
    "rb": "f",
    "back": "tab",
    "start": "esc",
    "guide": "m",
    "l3": "shift",   # sprint (tap the stick)
    "r3": "v",       # melee (tap the right stick)
    "share": "tab",
    "touchpad": "tab",
    # Triggers -> mouse buttons
    "lt_mouse": "right",  # aim
    "rt_mouse": "left",   # fire
    # D-pad -> arrow keys
    "dpad_up": "up",
    "dpad_down": "down",
    "dpad_left": "left",
    "dpad_right": "right",
}

_BTN_KEY_FIELDS: tuple[tuple[int, str], ...] = (
    (BTN_A, "a"),
    (BTN_B, "b"),
    (BTN_X, "x"),
    (BTN_Y, "y"),
    (BTN_LB, "lb"),
    (BTN_RB, "rb"),
    (BTN_BACK, "back"),
    (BTN_START, "start"),
    (BTN_GUIDE, "guide"),
    (BTN_L3, "l3"),
    (BTN_R3, "r3"),
    (BTN_SHARE, "share"),
    (BTN_TOUCHPAD, "touchpad"),
)

_DPAD_KEY_FIELDS: tuple[tuple[int, str], ...] = (
    (DPAD_UP, "dpad_up"),
    (DPAD_RIGHT, "dpad_right"),
    (DPAD_DOWN, "dpad_down"),
    (DPAD_LEFT, "dpad_left"),
)


class KeyboardBackend:
    """Maps the controller onto keyboard keys + mouse (no driver required).

    Right stick moves the mouse like a typical FPS camera, LT = right mouse
    button (aim) and RT = left mouse button (fire).  Everything is remappable
    in ``config.json``.
    """

    kind = "keyboard"
    label = "Keyboard + mouse fallback (pydirectinput)"

    STICK_THRESHOLD = 0.5
    TRIGGER_THRESHOLD = 0.5

    def __init__(self, config: dict[str, Any]) -> None:
        try:
            import pydirectinput
        except Exception as exc:  # pragma: no cover - dependency issue
            raise RuntimeError(f"Python package 'pydirectinput' is not available ({exc}).") from exc

        self._pdi = pydirectinput
        pydirectinput.PAUSE = 0.0
        pydirectinput.FAILSAFE = False
        self._kb: dict[str, str] = {**DEFAULT_KEYBOARD_MAP, **(config.get("keyboard") or {})}
        self._sensitivity = float(config.get("mouse_sensitivity", 1100))
        self._keys_down: set[str] = set()
        self._mouse_down: set[str] = set()
        self._acc_x = 0.0
        self._acc_y = 0.0
        self._error_logged = False

    def _call(self, fn, *args, **kwargs) -> None:
        try:
            fn(*args, **kwargs)
        except Exception as exc:  # invalid key name, desktop switch, etc.
            if not self._error_logged:
                self._error_logged = True
                log.warning("Keyboard backend input call failed (%s %r): %s", getattr(fn, "__name__", fn), args, exc)

    def _desired(self, r: Report) -> tuple[set[str], set[str]]:
        kb = self._kb
        keys: set[str] = set()
        mouse: set[str] = set()

        if r.ls[1] >= self.STICK_THRESHOLD:
            keys.add(kb["ls_up"])
        if r.ls[1] <= -self.STICK_THRESHOLD:
            keys.add(kb["ls_down"])
        if r.ls[0] <= -self.STICK_THRESHOLD:
            keys.add(kb["ls_left"])
        if r.ls[0] >= self.STICK_THRESHOLD:
            keys.add(kb["ls_right"])

        for bit, field in _BTN_KEY_FIELDS:
            if r.buttons & bit:
                keys.add(kb[field])
        for bit, field in _DPAD_KEY_FIELDS:
            if r.dpad & bit:
                keys.add(kb[field])

        if r.lt >= self.TRIGGER_THRESHOLD:
            mouse.add(kb.get("lt_mouse", ""))
        if r.rt >= self.TRIGGER_THRESHOLD:
            mouse.add(kb.get("rt_mouse", ""))

        keys.discard("")
        mouse.discard("")
        return keys, mouse

    def apply(self, report: Report, dt: float = 0.0) -> None:
        keys, mouse = self._desired(report)
        for key in keys - self._keys_down:
            self._call(self._pdi.keyDown, key)
        for key in self._keys_down - keys:
            self._call(self._pdi.keyUp, key)
        for button in mouse - self._mouse_down:
            self._call(self._pdi.mouseDown, button=button)
        for button in self._mouse_down - mouse:
            self._call(self._pdi.mouseUp, button=button)
        self._keys_down = keys
        self._mouse_down = mouse
        if report.rs == (0.0, 0.0):
            self._acc_x = 0.0
            self._acc_y = 0.0

    def tick(self, report: Report, dt: float = 0.0) -> None:
        x, y = report.rs
        if not (x or y) or dt <= 0.0:
            return
        self._acc_x += x * self._sensitivity * dt
        self._acc_y -= y * self._sensitivity * dt  # screen Y grows downwards
        dx = int(self._acc_x)
        dy = int(self._acc_y)
        if dx or dy:
            self._acc_x -= dx
            self._acc_y -= dy
            self._call(self._pdi.moveRel, dx, dy)

    def close(self) -> None:
        try:
            self.apply(NEUTRAL)
        except Exception:
            pass


# ---------------------------------------------------------------------------
class NullBackend:
    kind = "none"
    label = "None (inputs are received but not sent to Windows)"

    def apply(self, report: Report, dt: float = 0.0) -> None:
        pass

    def tick(self, report: Report, dt: float = 0.0) -> None:
        pass

    def close(self) -> None:
        pass


def create_backend(config: dict[str, Any]) -> tuple[Any, list[str]]:
    """Pick the best available backend.  Returns ``(backend, notes)``."""
    mode = str(config.get("backend", "auto")).lower()
    notes: list[str] = []

    if mode in ("auto", "gamepad", "vigem"):
        try:
            return GamepadBackend(), notes
        except Exception as exc:
            notes.append(str(exc))
            if mode != "auto":
                notes.append("Falling back to keyboard + mouse mode.")

    if mode in ("auto", "keyboard", "kb"):
        try:
            return KeyboardBackend(config), notes
        except Exception as exc:
            notes.append(str(exc))

    notes.append("No input backend available - the phone will connect but nothing will be pressed on the PC.")
    return NullBackend(), notes
