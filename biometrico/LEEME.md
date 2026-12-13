# Agente biométrico — Hikvision DS-K1T342MFWX

Programa pequeño que corre **dentro del gimnasio** (Raspberry Pi o mini PC conectada al mismo router que el terminal) y conecta el terminal con la web:

- **Vigencias → terminal** (cada 10 s): carga a cada cliente con su número (`JMP0012` → ID `12`) y sus fechas. El terminal **solo abre el torniquete si la membresía está vigente**, aunque se caiga internet.
- **Ingresos → web** (cada 5 s): cada rostro o huella reconocida se registra como asistencia (`facial` / `huella`). Sin internet, los guarda y los envía cuando vuelve.
- El rostro y la huella **nunca salen del terminal**.

| Persona en la web | En el terminal |
|---|---|
| Cliente con membresía | Acceso desde inicio hasta vencimiento |
| Cliente sin membresía o cuenta desactivada | Bloqueado |
| Entrenador | Acceso siempre (cuenta como asistencia) |
| Empleado / propietario / admin | Acceso siempre (no cuenta como asistencia) |
| Pase diario (visitante) | No está en el terminal: al cobrarlo en la app, el agente **abre el torniquete** (1-2 s). También hay botón **Abrir torniquete** (pide motivo, queda anotado) |
| Cuenta borrada en la web | Se borra del terminal (con su rostro y huella) |
| Código reutilizado por otra persona | Se borra el registro anterior antes de cargar a la nueva (nadie hereda un rostro ajeno) |

Si la web respondiera con la lista vacía (por un error), el agente **no borra a nadie** del terminal.

---

## 1. En Vercel (una sola vez)

1. Vercel → proyecto → **Settings → Environment Variables** → agrega `DEVICE_KEY` con una clave larga al azar.
2. **Redeploy**. Comprueba que `https://jmperformancecoca.com/api/device-checkin` responda `{"configured":true}`.

## 2. En el terminal Hikvision

1. **Encontrar la IP**: en la pantalla del terminal → menú (mantén presionado / ícono de engranaje, pide la clave de admin) → **Comunicación → WiFi** (o Red) → anota la **dirección IP** (ej. `192.168.1.64`).
2. Recomendado: pide al técnico o configura en el router una **IP fija** para el terminal (si cambia, el agente deja de encontrarlo).
3. **Hora**: en el panel web (`http://IP-del-terminal` → usuario `admin`) → Configuración → Sistema → Hora: zona **UTC-05:00** y **NTP** activado.
4. Registrar clientes: **no crees personas a mano**. El agente las crea solo con su ID. En el terminal busca la persona por su ID (el número de su código) y solo **agrega su rostro o huella**.

## 3. En la Raspberry Pi / mini PC

1. Instala **Node.js 18 o superior** (`node --version`).
2. Copia la carpeta `biometrico` al equipo.
3. Copia `config.ejemplo.json` como **`config.json`** y complétalo:
   - `terminal_ip`: la IP del paso 2
   - `terminal_clave`: la clave de `admin` del terminal
   - `clave_equipo`: la misma `DEVICE_KEY` de Vercel
4. Prueba: `node agente.js --probar` → todo debe salir con ✓.
5. Inicia: `node agente.js`

### Que arranque solo al encender (Raspberry Pi / Linux)

```bash
sudo cp jmp-biometrico.service /etc/systemd/system/
sudo nano /etc/systemd/system/jmp-biometrico.service   # ajusta la ruta y el usuario si no es /home/pi/biometrico
sudo systemctl enable --now jmp-biometrico
journalctl -u jmp-biometrico -f                          # ver lo que hace
```

### Que arranque solo (Windows)

**Fácil:** copia la carpeta (con `config.json` y `estado.json`), instala Node.js y haz clic derecho en `instalar-windows.ps1` → *Ejecutar con PowerShell*. Prueba la conexión, programa el arranque y evita que la PC se suspenda. **Apaga el agente en la otra PC**: solo debe haber uno.

A mano:

En PowerShell (cambia la ruta si la carpeta está en otro lugar):

```powershell
$dir = "C:\Users\aldai\gym.performance\biometrico"
$accion = New-ScheduledTaskAction -Execute "C:\Windows\System32\conhost.exe" -Argument "--headless `"C:\Program Files\nodejs\node.exe`" `"$dir\agente.js`"" -WorkingDirectory $dir
$alEntrar = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$cada5min = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650)
$ajustes = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName "JMPerformance Biometrico" -Action $accion -Trigger $alEntrar,$cada5min -Settings $ajustes -Force
```

- `conhost --headless` lo ejecuta **sin ventana**.
- Arranca al iniciar sesión en Windows, y **cada 5 minutos** Windows revisa: si el agente se cerró, lo vuelve a abrir; si ya está corriendo, no hace nada.
- Para que funcione tras un corte de luz, Windows debe **iniciar sesión solo** (o alguien debe entrar a la PC). Con permisos de administrador se puede usar el disparador *Al iniciar el sistema* en su lugar.
- Detenerlo: `Stop-ScheduledTask "JMPerformance Biometrico"` · Quitarlo: `Unregister-ScheduledTask "JMPerformance Biometrico"`

---

## Archivos

| Archivo | Qué es |
|---|---|
| `agente.js` | El programa |
| `config.json` | Tu configuración con claves (**no se sube a GitHub**) |
| `estado.json` | Lo que ya se sincronizó, ingresos pendientes (se crea solo) |
| `agente.log` | Registro de actividad (se crea solo) |

Si algo falla, revisa `agente.log` o ejecuta `node agente.js --probar`.

Probar la apertura remota (abre el torniquete una vez): `node agente.js --abrir`. Requiere `supabase/043_abrir_torniquete.sql`.

Si al hacer clic derecho → *Ejecutar con PowerShell* la ventana se cierra sola, usa:
`powershell -ExecutionPolicy Bypass -File "C:\ruta\instalar-windows.ps1"`

## Rostros desde la app (selfie)

Los clientes pueden tomarse una selfie en la app (**Mi membresía → Entrar con mi rostro**) y recepción puede tomarles la foto desde **Clientes → 📷**.
El agente revisa cada 20 s las fotos nuevas, las carga en el terminal como rostro del ID del cliente y le avisa a la web si el terminal la aceptó (✅ Listo) o no (❌ Repetir foto, con el motivo).
Si el cliente retira su autorización, el agente borra el rostro del terminal.

Prueba manual con una foto (desde esta carpeta):

    node agente.js --foto 2 foto.jpg

Requiere `supabase/023_rostros.sql` ejecutado y la web actualizada (`/api/device-faces`). Después de actualizar este archivo, reinicia el agente.
