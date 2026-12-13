param([string]$Address='127.0.0.1',[int]$Port=32562,[string]$Data="$env:LOCALAPPDATA\ArashPilot562")
$ErrorActionPreference='Stop'
if ($Address -notmatch '^(127\.0\.0\.1|192\.168\.\d{1,3}\.\d{1,3})$') { throw 'Private address only' }
if (!(Test-Path -LiteralPath $Data)) {
 New-Item -ItemType Directory -Path $Data | Out-Null
 $sid=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 icacls.exe $Data /inheritance:r /grant:r "*${sid}:(OI)(CI)F" | Out-Null
 if ($LASTEXITCODE) {throw 'Cannot restrict data directory'}
}
$openssl='C:/Program Files/Git/usr/bin/openssl.exe'
$cert=Join-Path $Data cert.pem
$key=Join-Path $Data key.pem
if (!(Test-Path $cert)) {
 & $openssl req -new -x509 -days 14 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -keyout $key -out $cert -subj "/CN=$Address" -addext "subjectAltName=IP:$Address" -addext 'basicConstraints=critical,CA:FALSE'
 if ($LASTEXITCODE) {throw 'Certificate generation failed'}
}
& $openssl x509 -in $cert -noout -checkip $Address -fingerprint -sha256
$env:PILOT_DATA=$Data
$env:PILOT_IP=$Address
$env:PORT="$Port"
node "$PSScriptRoot/server.mjs"
