param(
    [string]$Port = "8003",
    [string]$BindHost = "0.0.0.0"
)

$ProjectRoot = Split-Path -Parent $PSScriptRoot
$ApiDir = Join-Path $ProjectRoot "apps\agente-ia"
$VenvPython = Join-Path $ProjectRoot ".venv\Scripts\python.exe"

# Remove conflicting portproxy rule (tolerates non-admin)
netsh interface portproxy delete v4tov4 listenport=$Port listenaddress=0.0.0.0 2>$null

# Start uvicorn
Write-Host "Iniciando Agente IA na porta $Port..."
Set-Location $ApiDir
& $VenvPython -m uvicorn app.main:app --reload --host $BindHost --port $Port
