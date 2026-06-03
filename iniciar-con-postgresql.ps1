$ErrorActionPreference = "Stop"

$env:PGHOST = "localhost"
$env:PGPORT = "5432"
$env:PGDATABASE = "cotizaciones_dez"
$env:PGUSER = "postgres"
if (-not $env:PORT) {
    $env:PORT = "3002"
}

$securePassword = Read-Host "Password de PostgreSQL para el usuario postgres" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($securePassword)
try {
    $env:PGPASSWORD = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
}
finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

node .\server.js
