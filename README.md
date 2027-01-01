# Project Sound

Reproductor de música de Jota para Android. Busca todos los MP3 del teléfono, te deja descartar lo que no es tuyo (como notas de voz) y pasa las canciones que elijas a una sola carpeta, **Música › Project Sound** (`Music/Project Sound`), para escucharlas juntas.

- `app/src/main/java/com/jota/pista/`: código Android (búsqueda y copia de MP3, reproductor con controles en la notificación y la pantalla de bloqueo, actualizaciones).
- `app/src/main/assets/www/`: las pantallas (HTML, CSS y JS). Abrir `index.html` en el navegador muestra una vista previa con canciones de ejemplo.
- `.github/workflows/build-apk.yml`: GitHub arma el APK firmado, firma las pantallas y publica la versión en Releases.
- `llaves/`: llaves de firma cifradas (se crean solas en la primera compilación). La clave vive en el secreto `FIRMA_CLAVE` del repositorio.

## Cuidado con tus archivos
Project Sound nunca borra nada por su cuenta. Al **mover**, primero copia cada canción entera a Música › Project Sound y después Android muestra su propio aviso para que confirmes el borrado de los originales. Descartar una canción solo la saca de la lista; el archivo sigue en el teléfono.

## Actualizaciones
La app revisa la última versión publicada. Si solo cambiaron las pantallas, baja `pantallas.zip`, comprueba su firma con la llave pública incluida en la app y la aplica sin instalar nada. Si cambió el código de Android, ofrece instalar el APK nuevo encima del anterior.
