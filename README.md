# Camera Viewer

Browser-based 2×2 live view for UniFi Protect cameras, powered by [go2rtc](https://github.com/AlexxIT/go2rtc) and nginx.

## Quick start

1. Copy the example config and add your stream URLs from UniFi Protect:

   ```bash
   cp setup.example.json setup.json
   ```

2. Start the stack:

   ```bash
   podman compose up -d
   ```

3. Open the viewer (auto-detected LAN URL is written to `public.json` on startup):

   ```bash
   podman compose logs init
   ```

   Or browse to `http://<host-ip>:8080`.

## Configuration

Edit `setup.json`:

- **`app.url`**: `"auto"` detects this machine's LAN IP, or set a fixed URL
- **`app.port`**: Web UI port (default `8080`)
- **`cameras`**: Paste RTSPS URLs from Protect; they are converted to RTSP automatically

`setup.json` is gitignored. Never commit real stream tokens.

## Windows + Podman

Podman on WSL may only expose port 8080 on localhost. For LAN access from other devices, run as Administrator:

```powershell
.\scripts\enable-lan-access.ps1
```

## Commands

```bash
podman compose up -d          # start
podman compose down           # stop
podman compose logs -f        # follow logs
podman compose up -d --force-recreate   # regenerate config and restart
```
