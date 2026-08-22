[README.md](https://github.com/user-attachments/files/31338338/README.md)
# Adivina la canción — Online v3

Versión reforzada para partidas con hasta **30 equipos**.

## Correcciones principales
- QR de sala restaurado mediante `/api/qr/:code`.
- El marcador de los celulares **ya no es clickeable**. Solo el botón grande `¡TOCAR!` puede reclamar el turno.
- Hasta 30 equipos, con colores automáticos.
- Reconexión automática de Socket.IO.
- Recuperación de sesión después de una desconexión.
- El servidor decide atómicamente el primer toque de cada ronda.
- Temporizador controlado por el servidor.
- Indicador de conexión y estado de cada equipo en el marcador.
- Endpoint `/health`.

## Render
Build Command: `npm install`
Start Command: `npm start`
Health Check Path: `/health`

Si se quiere fijar la URL usada por el QR, definir `PUBLIC_URL` con la URL pública del servicio. Si no, el servidor usa automáticamente el host desde el que se solicita el QR.
