# Expose camera viewer on your LAN IP (Podman/WSL does not publish ports on Windows LAN by default).
# Run in an elevated PowerShell: Right-click PowerShell -> Run as administrator
#   cd C:\Users\KEITH\Documents\Cursor\cameras\scripts
#   .\enable-lan-access.ps1

$Port = 8080
$Listen = "0.0.0.0"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    Write-Error "Run this script as Administrator."
    exit 1
}

function Get-PodmanWslIp {
    $machine = (podman machine list --format "{{.Name}}" 2>$null | Select-Object -First 1)
    if (-not $machine) {
        throw "No Podman machine found. Start Podman first."
    }
    $distro = "podman-$($machine.ToLower())"
    $line = wsl -d $distro -- ip -4 -o addr show eth0 2>$null
    if (-not $line) {
        throw "Could not read IP from WSL distro '$distro'. Is the Podman machine running?"
    }
    $ipWithMask = ($line.Trim() -split '\s+')[3]
    return ($ipWithMask -split '/')[0]
}

$Target = Get-PodmanWslIp
Write-Host "Podman WSL target: ${Target}:$Port"

# Verify the app responds inside WSL before adding port proxy
$code = wsl -d "podman-$(((podman machine list --format '{{.Name}}' | Select-Object -First 1).ToLower()))" -- curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$Port/" 2>$null
if ($code -ne "200") {
    Write-Error "Camera viewer is not responding inside Podman (HTTP $code). Run: podman compose up -d"
    exit 1
}

# Remove old rule if present, then add port proxy to WSL (NOT 127.0.0.1 — that breaks localhost)
netsh interface portproxy delete v4tov4 listenaddress=$Listen listenport=$Port 2>$null | Out-Null
netsh interface portproxy add v4tov4 listenaddress=$Listen listenport=$Port connectaddress=$Target connectport=$Port

$ruleName = "Camera Viewer TCP $Port"
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue
New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null

Write-Host ""
Write-Host "Port proxy and firewall rule added for TCP $Port."
Write-Host ""
netsh interface portproxy show all

$lanIp = (Get-NetIPAddress -AddressFamily IPv4 |
    Where-Object { $_.IPAddress -like '192.168.55.*' } |
    Select-Object -First 1 -ExpandProperty IPAddress)

Write-Host ""
Write-Host "Open on this PC:"
Write-Host "  http://127.0.0.1:$Port/"
if ($lanIp) {
    Write-Host ""
    Write-Host "Open from other devices on your network:"
    Write-Host "  http://${lanIp}:$Port/"
}
Write-Host ""
Write-Host "If the Podman machine restarts, re-run this script (WSL IP may change)."
