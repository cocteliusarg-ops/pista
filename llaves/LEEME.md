# Llaves de Project Sound

- `pista.p12`: llave que firma el APK. Está protegida con la clave del secreto `FIRMA_CLAVE` (solo GitHub la conoce).
- `pantallas.pem`: llave que firma las actualizaciones de pantallas, cifrada con la misma clave.
- La llave pública de las pantallas está en `app/src/main/assets/llave_pantallas.pub`; la app la usa para comprobar que cada actualización viene de aquí.

GitHub las crea solas en la primera compilación que tenga el secreto `FIRMA_CLAVE`. No las borres: sin ellas, la próxima versión no se podría instalar encima.
