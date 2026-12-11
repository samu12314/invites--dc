# Aura Invite Tracker

Bot de invitaciones con Components V2, Turso y keep-alive para Render.

## 1. Discord Developer Portal
1. Bot → activa **Server Members Intent** y **Message Content Intent**.
2. Invita el bot con estos permisos: Ver canales, Enviar mensajes, Leer historial, **Gestionar servidor** (necesario para leer invitaciones) y **Gestionar roles**.
3. En Ajustes del servidor → Roles, coloca el rol del bot **por encima** de los roles de recompensa.

## 2. Turso
```bash
turso auth signup
turso db create aura-invites
turso db show aura-invites --url        # TURSO_DATABASE_URL
turso db tokens create aura-invites     # TURSO_AUTH_TOKEN
```
Las tablas se crean solas al iniciar el bot.

## 3. Render (Web Service)
1. Sube este proyecto a GitHub (sin `.env`).
2. Render → New → **Web Service** → conecta el repo.
3. Build Command: `npm install` · Start Command: `npm start`.
4. Instance Type: Free (o Starter de $7 para que nunca duerma).
5. Environment: `TOKEN`, `CLIENT_ID`, `GUILD_ID`, `TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN` (y opcional `LOG_CHANNEL_ID`).
6. Settings → Health Check Path: `/health`.

## 4. UptimeRobot (para que no se duerma)
1. Add New Monitor → tipo **HTTP(s)**.
2. URL: `https://TU-SERVICIO.onrender.com/health`
3. Intervalo: **5 minutos**.
4. Guarda. El bot responde 200 a GET y HEAD, así que funciona con cualquier tipo de petición.

Además, el bot se auto-visita cada 10 minutos usando `RENDER_EXTERNAL_URL` (Render la define automáticamente) como respaldo.
