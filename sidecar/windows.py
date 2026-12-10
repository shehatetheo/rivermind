"""Ask macOS where windows are.

Uses Quartz (CoreGraphics). Coordinates come back in screen points with the
origin at the top left of the main display, which is the same system Electron
uses, so no conversion is needed.
"""

import Quartz

MIN_SIZE = 200  # ignore tiny windows (tooltips, menu bar items)


def _to_dict(info):
    b = info.get(Quartz.kCGWindowBounds, {})
    return {
        "id": int(info.get(Quartz.kCGWindowNumber, 0)),
        "pid": int(info.get(Quartz.kCGWindowOwnerPID, 0)),
        "app": str(info.get(Quartz.kCGWindowOwnerName, "") or ""),
        # Title is only filled in once Screen Recording permission is granted.
        "title": str(info.get(Quartz.kCGWindowName, "") or ""),
        "x": float(b.get("X", 0)),
        "y": float(b.get("Y", 0)),
        "w": float(b.get("Width", 0)),
        "h": float(b.get("Height", 0)),
        "onscreen": bool(info.get(Quartz.kCGWindowIsOnscreen, False)),
    }


def list_windows():
    """Normal app windows currently on screen, front to back."""
    opts = (
        Quartz.kCGWindowListOptionOnScreenOnly
        | Quartz.kCGWindowListExcludeDesktopElements
    )
    infos = Quartz.CGWindowListCopyWindowInfo(opts, Quartz.kCGNullWindowID) or []
    out = []
    for info in infos:
        if info.get(Quartz.kCGWindowLayer, 0) != 0:  # 0 = normal window layer
            continue
        w = _to_dict(info)
        if w["w"] < MIN_SIZE or w["h"] < MIN_SIZE:
            continue
        out.append(w)
    return out


def get_window(window_id):
    """One window by id, or None if it no longer exists."""
    infos = Quartz.CGWindowListCopyWindowInfo(
        Quartz.kCGWindowListOptionIncludingWindow, window_id
    )
    if not infos:
        return None
    return _to_dict(infos[0])
