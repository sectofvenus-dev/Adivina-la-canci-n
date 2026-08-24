[README.md](https://github.com/user-attachments/files/31387150/README.md)
# Adivina la canción Online v4

Juego online en tiempo real con salas, código, QR, hasta 30 equipos, reconexión automática y nueva partida.

## Render
- Build Command: `npm install`
- Start Command: `npm start`
- Health Check Path: `/health`

## Estructura
- `server.js`
- `package.json`
- `public/index.html`

## Novedades v4
- Botón **Nueva partida**: cierra la sala anterior y genera código + QR nuevos.
- **Nueva canción** mantiene equipos y puntajes.
- Pantalla de espera con equipos conectados/desconectados.
- Hasta 30 equipos.
- QR servido desde `/api/qr/CODIGO`.
- Reconexión automática y recuperación de sesión.
- El servidor es la única autoridad para decidir quién tocó primero.
- Los cuadros del marcador no son interactivos.
