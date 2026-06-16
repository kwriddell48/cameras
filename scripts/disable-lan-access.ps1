# Remove LAN port forwarding for the camera viewer (run as Administrator).

$Port = 8080
$Listen = "0.0.0.0"
$ruleName = "Camera Viewer TCP $Port"

$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
)
if (-not $isAdmin) {
    Write-Error "Run this script as Administrator."
    exit 1
}

netsh interface portproxy delete v4tov4 listenaddress=$Listen listenport=$Port 2>$null | Out-Null
Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction SilentlyContinue

Write-Host "Removed port proxy and firewall rule for TCP $Port."
Write-Host "Local access via Podman: http://127.0.0.1:$Port/"
Write-Host "If that fails, run: podman compose up -d"
