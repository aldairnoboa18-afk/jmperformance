# Instala el agente biométrico en esta computadora (Windows) para que arranque solo.
# Uso: clic derecho en este archivo → "Ejecutar con PowerShell"  (o en PowerShell: .\instalar-windows.ps1)
# Requisitos: Node.js instalado (nodejs.org, versión LTS) y config.json en esta misma carpeta.
$ErrorActionPreference = 'Stop'
$dir = $PSScriptRoot
Write-Host "`n=== Agente biométrico JMPERFORMANCE ===`nCarpeta: $dir`n"

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host "Falta Node.js. Instálalo desde https://nodejs.org (botón LTS) y vuelve a ejecutar este archivo." -ForegroundColor Red; Read-Host "Enter para salir"; exit 1 }
if (-not (Test-Path "$dir\config.json")) { Write-Host "Falta config.json en esta carpeta (cópialo de la otra computadora)." -ForegroundColor Red; Read-Host "Enter para salir"; exit 1 }
Write-Host "Node: $node ($(& $node --version))"

Write-Host "`n1) Probando conexión con el terminal y con la web..." -ForegroundColor Cyan
& $node "$dir\agente.js" --probar
$ok = Read-Host "`n¿Salió todo con ✓? (s/n)"
if ($ok -ne 's') { Write-Host "Revisa que esta PC esté en la misma red WiFi/cable que el torniquete y vuelve a intentar." -ForegroundColor Yellow; Read-Host "Enter para salir"; exit 1 }

Write-Host "`n2) Programando el arranque automático..." -ForegroundColor Cyan
$accion = New-ScheduledTaskAction -Execute "C:\Windows\System32\conhost.exe" -Argument "--headless `"$node`" `"$dir\agente.js`"" -WorkingDirectory $dir
$alEntrar = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$cada5min = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "JMPerformance Biometrico" -Action $accion -Trigger $alEntrar,$cada5min -Settings $ajustes -Force | Out-Null
Start-ScheduledTask -TaskName "JMPerformance Biometrico"

Write-Host "`n3) Evitando que la PC se suspenda (enchufada)..." -ForegroundColor Cyan
powercfg /change standby-timeout-ac 0
powercfg /change hibernate-timeout-ac 0

Start-Sleep -Seconds 8
Write-Host "`nÚltimas líneas del registro (agente.log):" -ForegroundColor Cyan
if (Test-Path "$dir\agente.log") { Get-Content "$dir\agente.log" -Tail 8 }
Write-Host "`nListo. El agente corre en segundo plano, arranca al iniciar sesión y se revisa cada 5 minutos." -ForegroundColor Green
Write-Host "IMPORTANTE: apaga el agente en la otra computadora (solo debe haber UNO funcionando)."
Read-Host "`nEnter para cerrar"
