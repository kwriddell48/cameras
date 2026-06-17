#!/usr/bin/env python3
"""Read setup.json and generate go2rtc.yaml with RTSP stream URLs."""

import json
import os
import socket
import sys
from pathlib import Path
from urllib.parse import urlparse

DEFAULT_APP_PORT = 8080
DEBUG = True


def debug(msg: str) -> None:
    if DEBUG:
        print(f"[generate-config] {msg}", flush=True)


def convert_url(url: str) -> str:
    """Convert UniFi Protect secure stream URL to local RTSP.

    UniFi pattern (paste the RTSPS URL from Protect as-is in setup.json):
      rtsps://NVR_IP:7441/RANDOM_STRING?enableSrtp
    becomes:
      rtsp://NVR_IP:7447/RANDOM_STRING

    Three changes:
      1. rtsps://  ->  rtsp://
      2. port 7441 ->  7447
      3. remove ? and everything after it
    """
    if not url.startswith("rtsps://"):
        debug(f"URL unchanged (already RTSP or other): {url}")
        return url

    parsed = urlparse(url)
    host = parsed.hostname or ""
    # Protect RTSPS uses 7441; plain RTSP on LAN uses 7447
    port = 7447 if parsed.port in (7441, None) else parsed.port
    token = parsed.path  # urlparse strips ?query automatically
    rtsp = f"rtsp://{host}:{port}{token}"
    debug(f"Converted RTSPS -> RTSP: {url} -> {rtsp}")
    return rtsp


def nvr_host_from_cameras(cameras: list) -> str | None:
    for cam in cameras:
        url = cam.get("url")
        if not url:
            continue
        host = urlparse(url).hostname
        if host:
            return host
    return None


def detect_lan_ip(route_host: str | None = None) -> str | None:
    """Pick the local IPv4 used to reach route_host (usually the NVR) or the internet."""
    targets: list[tuple[str, int]] = []
    if route_host:
        targets.append((route_host, 7447))
    targets.extend([("8.8.8.8", 80), ("1.1.1.1", 80)])

    for host, port in targets:
        try:
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
                sock.settimeout(1)
                sock.connect((host, port))
                ip = sock.getsockname()[0]
        except OSError:
            continue
        if ip and not ip.startswith("127."):
            debug(f"Detected LAN IP {ip} via route to {host}:{port}")
            return ip
    return None


def app_port(app_config: dict) -> int:
    if os.environ.get("APP_PORT"):
        return int(os.environ["APP_PORT"])
    if app_config.get("port"):
        return int(app_config["port"])
    url = app_config.get("url", "")
    if url and url not in ("auto", ""):
        parsed = urlparse(url)
        if parsed.port:
            return parsed.port
    return DEFAULT_APP_PORT


def resolve_app_url(data: dict, cameras: list) -> tuple[str, str | None, bool]:
    """Return (full_url, detected_ip_or_none, was_auto_resolved)."""
    app_config = data.get("app", {})

    if os.environ.get("APP_URL"):
        url = os.environ["APP_URL"].rstrip("/")
        debug(f"Using APP_URL from environment: {url}")
        return url, urlparse(url).hostname, False

    url_setting = (app_config.get("url") or "auto").strip()
    port = app_port(app_config)

    if url_setting.lower() not in ("auto", ""):
        url = url_setting.rstrip("/")
        debug(f"Using app.url from setup.json: {url}")
        return url, urlparse(url).hostname, False

    route_host = nvr_host_from_cameras(cameras)
    ip = detect_lan_ip(route_host)
    if not ip:
        ip = "127.0.0.1"
        debug("Could not detect LAN IP; falling back to 127.0.0.1")

    url = f"http://{ip}:{port}"
    return url, ip, True


def load_setup(path: Path) -> dict:
    debug(f"Loading setup from {path}")
    with path.open(encoding="utf-8") as f:
        data = json.load(f)
    debug(f"Loaded setup: app.url={data.get('app', {}).get('url')}, cameras={len(data.get('cameras', []))}")
    return data


def output_dir(setup_path: Path) -> Path:
    container = Path("/config")
    if setup_path.parent == container:
        return container
    local = setup_path.parent / "config"
    local.mkdir(parents=True, exist_ok=True)
    return local


def write_file(path: Path, content: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    debug(f"Wrote {path} ({len(content)} bytes)")
    print(f"Generated {path}")
    print("-" * 40)
    print(content.rstrip())
    print("-" * 40)


def maybe_update_setup(setup_path: Path, data: dict, resolved_url: str, was_auto: bool) -> None:
    if not was_auto:
        return
    if os.environ.get("UPDATE_SETUP", "").lower() not in ("1", "true", "yes"):
        debug("Keeping setup.json unchanged (set UPDATE_SETUP=1 to write resolved app.url)")
        return
    # setup.json is mounted :ro in compose — writing back will fail.
    # To use UPDATE_SETUP, change the compose mount to remove :ro.
    debug("WARNING: UPDATE_SETUP=1 set but setup.json is mounted read-only in compose — skipping write")
    print("WARNING: UPDATE_SETUP=1 is set but setup.json mount is :ro — app.url not persisted.")


def main() -> int:
    debug("Starting config generation")
    config_path = Path("/config/setup.json")
    if not config_path.exists():
        config_path = Path(__file__).resolve().parent.parent / "setup.json"
        debug(f"Container path missing, using local: {config_path}")

    if not config_path.exists():
        print(f"Error: setup.json not found at {config_path}", file=sys.stderr)
        return 1

    data = load_setup(config_path)
    cameras = data.get("cameras", [])
    if not cameras:
        print("Error: no cameras defined in setup.json", file=sys.stderr)
        return 1

    app_url, detected_ip, was_auto = resolve_app_url(data, cameras)
    port = app_port(data.get("app", {}))
    debug(f"Resolved app URL: {app_url}")

    # Allow any WebSocket Origin so the UI works when opened via:
    # localhost, 127.0.0.1, or the machine's LAN IP.
    lines = ["api:", "  origin: \"*\"", "streams:"]
    camera_entries = []
    for cam in cameras:
        cam_id = cam.get("id")
        url = cam.get("url")
        if not cam_id or not url:
            print(f"Error: camera missing id or url: {cam}", file=sys.stderr)
            return 1
        debug(f"Processing camera id={cam_id} name={cam.get('name', cam_id)}")
        rtsp_url = convert_url(url)
        lines.append(f"  {cam_id}:")
        lines.append(f"    - {rtsp_url}")
        camera_entries.append({
            "id": cam_id,
            "name": cam.get("name", cam_id),
            # url intentionally omitted — RTSP credentials must not reach the browser
        })

    out = output_dir(config_path)
    go2rtc_content = "\n".join(lines) + "\n"
    write_file(out / "go2rtc.yaml", go2rtc_content)

    public = {
        "app": {
            "url": app_url,
            "port": port,
        },
        "cameras": camera_entries,
    }
    if detected_ip:
        public["app"]["detected_ip"] = detected_ip

    public_content = json.dumps(public, indent=2) + "\n"
    write_file(out / "public.json", public_content)

    maybe_update_setup(config_path, data, app_url, was_auto)

    debug(f"Done — {len(camera_entries)} camera(s), app url {app_url}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
