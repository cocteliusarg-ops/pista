package com.jota.pista;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/** Lo que las pantallas le piden a Android. */
final class Bridge {
    private final MainActivity act;
    private final File copia;

    Bridge(MainActivity a) {
        act = a;
        copia = new File(a.getFilesDir(), "pista.json");
    }

    // ---------- tus preferencias (descartados, orden) ----------

    @JavascriptInterface
    public synchronized void save(String json) {
        if (json == null || json.length() > 5_000_000) return;
        File tmp = new File(copia.getPath() + ".tmp");
        try (FileOutputStream o = new FileOutputStream(tmp)) {
            o.write(json.getBytes(StandardCharsets.UTF_8));
            o.getFD().sync();
        } catch (Exception e) { return; }
        //noinspection ResultOfMethodCallIgnored
        tmp.renameTo(copia);
    }

    @JavascriptInterface
    public synchronized String load() {
        if (!copia.isFile()) return "";
        try (FileInputStream in = new FileInputStream(copia)) {
            byte[] b = new byte[(int) copia.length()];
            int n = 0, r;
            while (n < b.length && (r = in.read(b, n, b.length - n)) > 0) n += r;
            return new String(b, 0, n, StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }

    // ---------- permiso y archivos ----------

    @JavascriptInterface public boolean tienePermiso() { return act.tienePermiso(); }
    @JavascriptInterface public void pedirPermiso() { act.pedirPermiso(); }
    /** "todo" = todos los MP3 del teléfono; "pista" = solo tu carpeta. Responde en window.__onLista. */
    @JavascriptInterface public void buscar(String cual) { act.escanear("todo".equals(cual)); }
    @JavascriptInterface public void pasar(String json) { act.pasar(json); }
    @JavascriptInterface
    public void quitar(String json, String motivo) {
        String m = motivo != null && motivo.matches("[a-z]{1,12}") ? motivo : "quitar";
        try { act.pedirBorrar(new JSONArray(json), m); } catch (Exception ignored) {}
    }
    @JavascriptInterface public void compartir(String uri, String titulo) { act.compartir(uri, titulo); }

    // ---------- reproductor ----------

    @JavascriptInterface
    public void tocar(String temas, int inicio, double pos, boolean aleatorio) {
        try { Reproductor.tocarCola(act, new JSONArray(temas), inicio, (long) pos, aleatorio); } catch (Exception ignored) {}
    }
    @JavascriptInterface public void alternar() { Reproductor.comando(() -> Reproductor.vivo.alternar()); }
    @JavascriptInterface public void siguiente() { Reproductor.comando(() -> Reproductor.vivo.siguiente(true)); }
    @JavascriptInterface public void anterior() { Reproductor.comando(() -> Reproductor.vivo.anterior()); }
    @JavascriptInterface public void saltar(double ms) { Reproductor.comando(() -> Reproductor.vivo.saltar((long) ms)); }
    @JavascriptInterface public void aleatorio(boolean on) { Reproductor.comando(() -> Reproductor.vivo.ponerAleatorio(on)); }
    @JavascriptInterface public void repetir(int modo) { Reproductor.comando(() -> Reproductor.vivo.ponerRepetir(modo)); }
    @JavascriptInterface public void irA(String key) { Reproductor.comando(() -> Reproductor.vivo.irA(key == null ? "" : key)); }
    @JavascriptInterface public void detener() { Reproductor.comando(() -> Reproductor.vivo.cerrar()); }
    @JavascriptInterface public String estado() { return Reproductor.estado(); }
    @JavascriptInterface public String proximas() { return Reproductor.proximas(); }
    @JavascriptInterface
    public void encolar(String tema, boolean despues) {
        try {
            org.json.JSONObject o = new org.json.JSONObject(tema);
            if (Reproductor.vivo == null) { JSONArray a = new JSONArray(); a.put(o); Reproductor.tocarCola(act, a, 0, 0, false); return; }
            Reproductor.comando(() -> Reproductor.vivo.encolar(o, despues));
        } catch (Exception ignored) {}
    }
    private static boolean volOk(String v) { return v != null && v.matches("[a-z0-9_\\-]{1,40}"); }

    /** Recibe data:image/jpeg;base64,... y lo guarda como portada de esa canción. */
    @JavascriptInterface
    public boolean guardarPortada(String vol, double id, String dataUrl) {
        if (!volOk(vol) || dataUrl == null || !dataUrl.startsWith("data:image/jpeg;base64,") || dataUrl.length() > 6_000_000) return false;
        try {
            byte[] b = android.util.Base64.decode(dataUrl.substring(23), android.util.Base64.DEFAULT);
            boolean ok = Musica.guardarPropia(act, vol, (long) id, b);
            return ok;
        } catch (Exception e) { return false; }
    }

    @JavascriptInterface
    public void quitarPortada(String vol, double id) {
        if (!volOk(vol)) return;
        //noinspection ResultOfMethodCallIgnored
        Musica.propia(act, vol, (long) id).delete();
    }

    /** Avisa al reproductor que cambió el nombre o la portada de una canción. */
    @JavascriptInterface
    public void temaCambiado(String key, String titulo, String artista) {
        Reproductor.comando(() -> Reproductor.vivo.refrescarTema(key == null ? "" : key, titulo, artista));
    }

    /** La letra que trae el MP3 (Suno la guarda dentro), o "" si no tiene. */
    @JavascriptInterface
    public String letraMp3(String uri) {
        android.net.Uri u = Musica.uriSegura(uri);
        return u == null ? "" : Letras.leer(act, u);
    }

    // ---------- escuchar la canción para sincronizar la letra ----------

    @JavascriptInterface public String vozEstado() { return Voz.estado(act); }
    @JavascriptInterface public void vozBajar() { Voz.bajar(act); }
    @JavascriptInterface public void vozDetener() { Voz.detener(act); }
    @JavascriptInterface public void vozOlvidar() { Voz.detener(act); Voz.olvidarModelo(act); }

    @JavascriptInterface
    public void vozEscuchar(String key, String uri) {
        if (key == null || key.length() > 300 || Musica.uriSegura(uri) == null) return;
        Voz.escuchar(act, key, uri);
    }

    @JavascriptInterface
    public String vozPalabras(String key) { return key == null || key.length() > 300 ? "" : Voz.palabras(act, key); }

    @JavascriptInterface public void temporizador(double ms) { Reproductor.comando(() -> Reproductor.vivo.temporizador((long) ms)); }

    // ---------- app ----------

    @JavascriptInterface public void webReady() { act.webReady(); }
    @JavascriptInterface public String irPantalla() { String t = act.irA; act.irA = ""; return t; }
    @JavascriptInterface public void checkUpdate() { act.autoUpdate(true); }
    @JavascriptInterface public void installUpdate() { act.installUpdate(); }
    @JavascriptInterface public String pendingApk() { return Updater.prefs(act).getString("apkVersion", ""); }
    @JavascriptInterface public String version() { return Updater.appVersion(act) + " · pantallas " + Updater.webRun(act); }

    @JavascriptInterface public void vibrate(double ms) {
        try {
            android.os.Vibrator v = (android.os.Vibrator) act.getSystemService(Context.VIBRATOR_SERVICE);
            if (v != null) v.vibrate(android.os.VibrationEffect.createOneShot((long) Math.max(1, Math.min(200, ms)), android.os.VibrationEffect.DEFAULT_AMPLITUDE));
        } catch (Exception ignored) {}
    }
}
