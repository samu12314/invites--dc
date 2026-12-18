# Aura Minigames Bot

Bot de minijuegos solo para administradores. Por ahora incluye la **Ruleta Rusa**.

## Uso
- `,panel` (o `.panel`): abre el panel de minijuegos. Solo administradores y el owner; los demás son ignorados.
- En el panel eliges "Ruleta Rusa", seleccionas el canal donde se envía, el canal para reclamar el premio, y con "Premio y tiempo" defines el premio, el tiempo para unirse (`90s`, `2m`, `1h`) y la **pausa entre eliminaciones** (de 1 a 120 segundos, por defecto 6).
- Pulsas **Enviar ruleta**. Los jugadores se unen con un botón; al terminar el tiempo el bot los elimina uno por uno con frases y una imagen, hasta que queda un ganador.

## Render
Variables de entorno: `TOKEN` (obligatoria), `OWNER_ID` (opcional), `NODE_VERSION=22`.
Build: `npm install` · Start: `npm start` · Health Check Path: `/health`.
UptimeRobot: monitor HTTP(s) a `https://TU-SERVICIO.onrender.com/health` cada 5 minutos.

## Permisos del bot en el canal del juego
Ver canal, Enviar mensajes, Adjuntar archivos y Leer historial.
Intents (Developer Portal): Message Content Intent activado.
