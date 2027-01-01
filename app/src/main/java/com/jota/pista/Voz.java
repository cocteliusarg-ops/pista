package com.jota.pista;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.media.AudioFormat;
import android.media.MediaCodec;
import android.media.MediaExtractor;
import android.media.MediaFormat;
import android.net.Uri;
import android.os.IBinder;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Escucha tus canciones en el teléfono para sincronizar la letra.
 * Baja una sola vez el modelo de voz (release modelo-voz del repositorio) y después,
 * por cada canción que le pidas, guarda cada palabra que oyó con su segundo.
 * Trabaja como servicio para que siga aunque salgas de la app.
 */
public final class Voz extends Service {
    private static final String BASE = "https://github.com/cocteliusarg-ops/pista/releases/download/modelo-voz/";
    private static final String CANAL = "voz";
    private static final int NOTIF = 7;
    private static final String BAJAR = "bajar", ESCUCHAR = "escuchar", CANCELAR = "cancelar";

    interface Oyente { void aviso(String json); }
    static volatile Oyente oyente;

    // estado que ven las pantallas
    private static volatile String fase = "";          // "", "bajando", "escuchando"
    private static volatile long bajado, total;
    private static volatile float avance;
    private static volatile String escuchando = "", error = "";
    private static volatile boolean cancelar;

    private final ExecutorService cola = Executors.newSingleThreadExecutor();
    private final AtomicInteger pendientes = new AtomicInteger();
    private VozMotor motor;
    private PowerManager.WakeLock lock;

    static File carpeta(Context c) { return new File(c.getFilesDir(), "voz"); }
    private static File carpetaPalabras(Context c) { return new File(c.getFilesDir(), "voz_letras"); }
    static boolean listo(Context c) { return new File(carpeta(c), "listo.json").isFile(); }

    static String estado(Context c) {
        try {
            return new JSONObject()
                    .put("modelo", listo(c) ? "listo" : "falta")
                    .put("fase", fase).put("bajado", bajado).put("total", total)
                    .put("avance", avance).put("key", escuchando).put("error", error)
                    .put("libre", c.getFilesDir().getUsableSpace())
                    .toString();
        } catch (Exception e) { return "{}"; }
    }

    static void bajar(Context c) { arrancar(c, new Intent(c, Voz.class).setAction(BAJAR)); }

    static void escuchar(Context c, String key, String uri) {
        arrancar(c, new Intent(c, Voz.class).setAction(ESCUCHAR).putExtra("key", key).putExtra("uri", uri));
    }

    static void detener(Context c) {
        cancelar = true;
        arrancar(c, new Intent(c, Voz.class).setAction(CANCELAR));
    }

    private static void arrancar(Context c, Intent i) {
        try { c.startForegroundService(i); } catch (Exception e) { error = "no pude empezar"; avisar("error"); }
    }

    /** Las palabras que guardé de una canción, o "" si todavía no la escuché. */
    static String palabras(Context c, String key) {
        File f = new File(carpetaPalabras(c), nombre(key) + ".json");
        if (!f.isFile()) return "";
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[(int) f.length()];
            int n = 0, r;
            while (n < b.length && (r = in.read(b, n, b.length - n)) > 0) n += r;
            return new String(b, 0, n, StandardCharsets.UTF_8);
        } catch (Exception e) { return ""; }
    }

    static void olvidarModelo(Context c) {
        File[] fs = carpeta(c).listFiles();
        if (fs != null) for (File f : fs) //noinspection ResultOfMethodCallIgnored
            f.delete();
    }

    private static String nombre(String key) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-1");
            byte[] h = md.digest(key.getBytes(StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < 10; i++) sb.append(String.format("%02x", h[i]));
            return sb.toString();
        } catch (Exception e) { return String.valueOf(key.hashCode()); }
    }

    private static void avisar(String tipo) {
        Oyente o = oyente;
        if (o == null) return;
        try {
            JSONObject j = new JSONObject().put("tipo", tipo).put("fase", fase).put("bajado", bajado).put("total", total)
                    .put("avance", avance).put("key", escuchando).put("error", error);
            o.aviso(j.toString());
        } catch (Exception ignored) {}
    }

    // ---------- servicio ----------

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CANAL, "Sincronizar letras", NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
        PowerManager pm = getSystemService(PowerManager.class);
        lock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "ProjectSound:voz");
        lock.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent in, int flags, int startId) {
        mostrar("Preparando…", -1);
        String a = in == null ? "" : String.valueOf(in.getAction());
        if (CANCELAR.equals(a)) {
            if (pendientes.get() == 0) terminar();
            return START_NOT_STICKY;
        }
        cancelar = false;
        pendientes.incrementAndGet();
        final String key = in == null ? "" : in.getStringExtra("key");
        final String uri = in == null ? "" : in.getStringExtra("uri");
        cola.execute(() -> {
            try {
                lock.acquire(60 * 60 * 1000L);
                if (BAJAR.equals(a)) hacerBajada();
                else if (ESCUCHAR.equals(a)) hacerEscucha(key, uri);
            } catch (Throwable t) {
                if (!cancelar) { error = mensaje(t); avisar("error"); }
            } finally {
                fase = "";
                avisar("estado");
                if (pendientes.decrementAndGet() == 0) terminar();
            }
        });
        return START_NOT_STICKY;
    }

    private void terminar() {
        try { if (lock.isHeld()) lock.release(); } catch (Exception ignored) {}
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        cola.shutdownNow();
        if (motor != null) motor.close();
        try { if (lock.isHeld()) lock.release(); } catch (Exception ignored) {}
        super.onDestroy();
    }

    private static String mensaje(Throwable t) {
        String m = t.getMessage();
        if (t instanceof java.net.UnknownHostException || t instanceof java.net.SocketTimeoutException) return "sin internet";
        if (m != null && m.startsWith("espacio")) return "espacio";
        if (t instanceof OutOfMemoryError) return "memoria";
        return "falló";
    }

    private void mostrar(String texto, int porciento) {
        Intent abrir = new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pi = PendingIntent.getActivity(this, 0, abrir, PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder b = new Notification.Builder(this, CANAL)
                .setSmallIcon(R.drawable.ic_notif)
                .setContentTitle("Project Sound")
                .setContentText(texto)
                .setContentIntent(pi)
                .setOngoing(true)
                .setOnlyAlertOnce(true);
        if (porciento >= 0) b.setProgress(100, porciento, false);
        else b.setProgress(0, 0, true);
        try { startForeground(NOTIF, b.build(), ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC); }
        catch (Exception e) { try { getSystemService(NotificationManager.class).notify(NOTIF, b.build()); } catch (Exception ignored) {} }
    }

    // ---------- bajar el modelo ----------

    private void hacerBajada() throws Exception {
        if (listo(this)) return;
        fase = "bajando"; error = ""; bajado = 0; total = 0;
        avisar("estado");
        File dir = carpeta(this);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        JSONObject man = new JSONObject(leerTexto(BASE + "modelo.json"));
        JSONArray arch = man.getJSONArray("archivos");
        long suma = 0, yaHay = 0;
        for (int i = 0; i < arch.length(); i++) {
            JSONObject f = arch.getJSONObject(i);
            suma += f.getLong("bytes");
            File d = new File(dir, f.getString("nombre"));
            if (d.isFile() && d.length() == f.getLong("bytes")) yaHay += d.length();
            else { File p = new File(dir, f.getString("nombre") + ".part"); if (p.isFile()) yaHay += p.length(); }
        }
        total = suma; bajado = yaHay;
        if (dir.getUsableSpace() < (suma - yaHay) + 150L * 1024 * 1024) throw new Exception("espacio");
        for (int i = 0; i < arch.length(); i++) {
            if (cancelar) return;
            JSONObject f = arch.getJSONObject(i);
            String nom = f.getString("nombre");
            if (!nom.matches("[A-Za-z0-9._-]{1,64}")) throw new Exception("nombre raro");
            long bytes = f.getLong("bytes");
            File d = new File(dir, nom);
            if (d.isFile() && d.length() == bytes) continue;
            File p = new File(dir, nom + ".part");
            bajarArchivo(BASE + nom, p, bytes);
            if (cancelar) return;
            mostrar("Revisando el modelo de voz…", -1);
            if (!sha256(p).equalsIgnoreCase(f.getString("sha256"))) {
                //noinspection ResultOfMethodCallIgnored
                p.delete();
                throw new Exception("archivo dañado");
            }
            //noinspection ResultOfMethodCallIgnored
            p.renameTo(d);
        }
        try (FileOutputStream o = new FileOutputStream(new File(dir, "listo.json"))) { o.write(man.toString().getBytes(StandardCharsets.UTF_8)); }
        mostrar("Modelo de voz listo", 100);
        avisar("modelo");
    }

    private void bajarArchivo(String url, File destino, long bytes) throws Exception {
        long desde = destino.isFile() ? destino.length() : 0;
        if (desde > bytes) { //noinspection ResultOfMethodCallIgnored
            destino.delete(); desde = 0; }
        if (desde == bytes) return;
        HttpURLConnection h = abrir(url);
        if (desde > 0) h.setRequestProperty("Range", "bytes=" + desde + "-");
        int code = h.getResponseCode();
        if (code == 200 && desde > 0) desde = 0;                  // el servidor no respetó el pedazo: de nuevo
        else if (code != 200 && code != 206) throw new Exception("http " + code);
        long base = bajado - desde;
        try (InputStream in = h.getInputStream(); RandomAccessFile out = new RandomAccessFile(destino, "rw")) {
            out.setLength(desde);
            out.seek(desde);
            byte[] buf = new byte[256 * 1024];
            long hecho = desde, ultimo = 0;
            int r;
            while ((r = in.read(buf)) > 0) {
                if (cancelar) return;
                out.write(buf, 0, r);
                hecho += r;
                bajado = base + hecho;
                long ahora = System.currentTimeMillis();
                if (ahora - ultimo > 700) {
                    ultimo = ahora;
                    int pc = total > 0 ? (int) (bajado * 100 / total) : -1;
                    mostrar("Bajando el modelo de voz · " + (bajado >> 20) + " de " + (total >> 20) + " MB", pc);
                    avisar("estado");
                }
            }
        } finally { h.disconnect(); }
    }

    private static HttpURLConnection abrir(String url) throws Exception {
        HttpURLConnection h = (HttpURLConnection) new URL(url).openConnection();
        h.setConnectTimeout(20000);
        h.setReadTimeout(60000);
        h.setInstanceFollowRedirects(true);
        h.setRequestProperty("User-Agent", "ProjectSound-app");
        return h;
    }

    private static String leerTexto(String url) throws Exception {
        HttpURLConnection h = abrir(url);
        try (InputStream in = h.getInputStream()) {
            if (h.getResponseCode() != 200) throw new Exception("http " + h.getResponseCode());
            byte[] buf = new byte[8192];
            StringBuilder sb = new StringBuilder();
            java.io.ByteArrayOutputStream o = new java.io.ByteArrayOutputStream();
            int r;
            while ((r = in.read(buf)) > 0) { o.write(buf, 0, r); if (o.size() > 200_000) throw new Exception("muy grande"); }
            return o.toString("UTF-8");
        } finally { h.disconnect(); }
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (FileInputStream in = new FileInputStream(f)) {
            byte[] b = new byte[1 << 20];
            int r;
            while ((r = in.read(b)) > 0) md.update(b, 0, r);
        }
        StringBuilder sb = new StringBuilder();
        for (byte x : md.digest()) sb.append(String.format("%02x", x));
        return sb.toString();
    }

    // ---------- escuchar una canción ----------

    private void hacerEscucha(String key, String uri) throws Exception {
        if (key == null || key.isEmpty() || !listo(this)) return;
        Uri u = Musica.uriSegura(uri);
        if (u == null) return;
        fase = "escuchando"; escuchando = key; avance = 0; error = "";
        avisar("estado");
        mostrar("Escuchando tu canción para la letra…", 0);
        float[] x = decodificar(u);
        if (cancelar) return;
        if (motor == null) motor = new VozMotor(carpeta(this), Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() / 2)));
        JSONArray p = motor.palabras(x, f -> {
            avance = f;
            mostrar("Escuchando tu canción para la letra…", (int) (f * 100));
            avisar("estado");
        });
        x = null;
        if (cancelar) return;
        File dir = carpetaPalabras(this);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        try (FileOutputStream o = new FileOutputStream(new File(dir, nombre(key) + ".json"))) { o.write(p.toString().getBytes(StandardCharsets.UTF_8)); }
        avance = 1;
        avisar("palabras");
    }

    /** MP3 a audio mono de 16 kHz. */
    private float[] decodificar(Uri u) throws Exception {
        MediaExtractor ex = new MediaExtractor();
        ex.setDataSource(this, u, null);
        int pista = -1;
        MediaFormat fmt = null;
        for (int i = 0; i < ex.getTrackCount(); i++) {
            MediaFormat f = ex.getTrackFormat(i);
            String mime = f.getString(MediaFormat.KEY_MIME);
            if (mime != null && mime.startsWith("audio/")) { pista = i; fmt = f; break; }
        }
        if (pista < 0) { ex.release(); throw new Exception("sin audio"); }
        ex.selectTrack(pista);
        MediaCodec cod = MediaCodec.createDecoderByType(fmt.getString(MediaFormat.KEY_MIME));
        cod.configure(fmt, null, null, 0);
        cod.start();
        int sr = fmt.getInteger(MediaFormat.KEY_SAMPLE_RATE), canales = fmt.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
        int codif = AudioFormat.ENCODING_PCM_16BIT;
        float[] mono = new float[Math.max(1 << 16, sr * 60 * 4)];
        int n = 0;
        MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
        boolean finEntrada = false, fin = false;
        try {
            while (!fin) {
                if (cancelar) return new float[0];
                if (!finEntrada) {
                    int ib = cod.dequeueInputBuffer(10000);
                    if (ib >= 0) {
                        ByteBuffer b = cod.getInputBuffer(ib);
                        int tam = b == null ? -1 : ex.readSampleData(b, 0);
                        if (tam < 0) { cod.queueInputBuffer(ib, 0, 0, 0, MediaCodec.BUFFER_FLAG_END_OF_STREAM); finEntrada = true; }
                        else { cod.queueInputBuffer(ib, 0, tam, ex.getSampleTime(), 0); ex.advance(); }
                    }
                }
                int ob = cod.dequeueOutputBuffer(info, 10000);
                if (ob == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    MediaFormat of = cod.getOutputFormat();
                    sr = of.getInteger(MediaFormat.KEY_SAMPLE_RATE);
                    canales = of.getInteger(MediaFormat.KEY_CHANNEL_COUNT);
                    if (of.containsKey(MediaFormat.KEY_PCM_ENCODING)) codif = of.getInteger(MediaFormat.KEY_PCM_ENCODING);
                } else if (ob >= 0) {
                    ByteBuffer b = cod.getOutputBuffer(ob);
                    if (b != null && info.size > 0) {
                        b.position(info.offset); b.limit(info.offset + info.size);
                        b.order(ByteOrder.LITTLE_ENDIAN);
                        int muestras = codif == AudioFormat.ENCODING_PCM_FLOAT ? info.size / 4 : info.size / 2;
                        int cuadros = muestras / Math.max(1, canales);
                        if (n + cuadros > mono.length) mono = java.util.Arrays.copyOf(mono, Math.max(mono.length * 2, n + cuadros));
                        for (int k = 0; k < cuadros; k++) {
                            float s = 0;
                            for (int c = 0; c < canales; c++) s += codif == AudioFormat.ENCODING_PCM_FLOAT ? b.getFloat() : b.getShort() / 32768f;
                            mono[n++] = s / canales;
                        }
                    }
                    cod.releaseOutputBuffer(ob, false);
                    if ((info.flags & MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) fin = true;
                }
            }
        } finally {
            try { cod.stop(); } catch (Exception ignored) {}
            cod.release();
            ex.release();
        }
        return VozMotor.a16k(java.util.Arrays.copyOf(mono, n), sr);
    }
}
