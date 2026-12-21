# Aura Minigames Bot

Bot de minijuegos solo para administradores. Incluye **Ruleta Rusa** y **Escribe rápido**.

## Uso
- `,panel` (o `.panel`): abre el panel de minijuegos. Solo administradores y el owner; los demás son ignorados.
- En el panel eliges "Ruleta Rusa", seleccionas el canal donde se envía, el canal para reclamar el premio, y con "Premio y tiempo" defines el premio, el tiempo para unirse (`90s`, `2m`, `1h`) y la **pausa entre eliminaciones** (de 1 a 120 segundos, por defecto 6).
- Pulsas **Enviar ruleta**. Los jugadores se unen con un botón; al terminar el tiempo el bot los elimina uno por uno con frases y una imagen, hasta que queda un ganador.

## Escribe rápido
Se configura desde `,panel` → **Escribe rápido**:
- Canal donde se envía, canal para reclamar (opcional), premio y en cuánto tiempo aparece la palabra.
- **Palabra personalizada**: una sola palabra, sin espacios (se dibuja igual: mayúsculas, tildes, signos...) o **dificultad**: Fácil, Medio, Difícil, Imposible o Troll (códigos al azar como `A8m1n2JcnD9`).
- **Vista previa** privada para ver cómo queda la imagen antes de enviarla.
- El bot publica un anuncio con cuenta regresiva y, al terminar, la imagen. Gana solo el primero que escriba la palabra EXACTA; el bot le responde con el tiempo. Lo demás lo ignora.

## Comandos
- `,panel`: panel de minijuegos.
- `,ping`: velocidad y estado del bot.
- `,permiso @usuario` / `,permiso @rol`: da permiso para usar el bot. `,permiso quitar @x` lo quita y `,permiso` muestra la lista. **Solo el owner.**
Los administradores de Discord y el owner siempre pueden usar el bot; los demás son ignorados.

## Render
Variables de entorno: `TOKEN` (obligatoria), `OWNER_ID` (opcional), `NODE_VERSION=22`, y `TURSO_DATABASE_URL` + `TURSO_AUTH_TOKEN` para que `,permiso` se guarde entre reinicios.
Build: `npm install` · Start: `npm start` · Health Check Path: `/health`.
UptimeRobot: monitor HTTP(s) a `https://TU-SERVICIO.onrender.com/health` cada 5 minutos.

## Permisos del bot en el canal del juego
Ver canal, Enviar mensajes, Adjuntar archivos y Leer historial (el panel avisa si falta alguno).
Intents (Developer Portal): Message Content Intent activado.
