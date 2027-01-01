package com.jota.pista;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaMetadata;
import android.media.MediaPlayer;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Random;

/**
 * Reproduce tu música aunque apagues la pantalla o cambies de app.
 * Muestra los controles en la notificación, en la pantalla de bloqueo y en los auriculares.
 */
public class Reproductor extends Service implements AudioManager.OnAudioFocusChangeListener {

    static final String CANAL = "sonando";
    static final int NOTIF = 7;
    static final String A_COLA = "cola", A_ALTERNAR = "alternar", A_SIG = "sig", A_ANT = "ant", A_CERRAR = "cerrar";

    /** Avisa a la pantalla cuando cambia algo (la pone MainActivity). */
    static volatile Runnable oyente;
    static volatile Reproductor vivo;
    private static volatile JSONArray colaNueva;
    private static volatile int inicioNuevo;
    private static volatile long posNueva;
    private static volatile boolean mezclaNueva;

    private static final Handler main = new Handler(Looper.getMainLooper());

    static final class Tema {
        String key, uri, titulo, artista, vol;
        long id, dur;
    }

    private final List<Tema> cola = new ArrayList<>();
    private int[] orden = new int[0];
    private int paso = -1; // posición dentro de orden
    private boolean aleatorio = false;
    private int repetir = 0; // 0 no, 1 toda la lista, 2 una canción

    private MediaPlayer mp;
    private boolean listo = false, sonando = false, pausaPorFoco = false;
    private long buscarAl = -1;
    private boolean quieto = false; // cargar la canción pero sin que suene
    private MediaSession sesion;
    private AudioManager am;
    private AudioFocusRequest foco;
    private Bitmap portada;
    private String portadaDe = "";
    private boolean ruidoRegistrado = false;

    private final BroadcastReceiver ruido = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) { if (sonando) pausar(); } // se desconectaron los auriculares
    };

    // ---------- desde la pantalla ----------

    static void tocarCola(Context c, JSONArray temas, int inicio, long pos, boolean mezclar) {
        colaNueva = temas;
        mezclaNueva = mezclar;
        inicioNuevo = inicio;
        posNueva = pos;
        Intent i = new Intent(c, Reproductor.class).setAction(A_COLA);
        c.startForegroundService(i);
    }

    static void comando(Runnable r) { main.post(() -> { if (vivo != null) r.run(); }); }

    // ---------- ciclo de vida ----------

    @Override
    public void onCreate() {
        super.onCreate();
        vivo = this;
        am = (AudioManager) getSystemService(AUDIO_SERVICE);
        NotificationManager nm = getSystemService(NotificationManager.class);
        NotificationChannel ch = new NotificationChannel(CANAL, "Reproducción", NotificationManager.IMPORTANCE_LOW);
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);

        sesion = new MediaSession(this, "Project Sound");
        sesion.setCallback(new MediaSession.Callback() {
            @Override public void onPlay() { reanudar(); }
            @Override public void onPause() { pausar(); }
            @Override public void onSkipToNext() { siguiente(true); }
            @Override public void onSkipToPrevious() { anterior(); }
            @Override public void onSeekTo(long ms) { saltar(ms); }
            @Override public void onStop() { cerrar(); }
        });
        Intent abrir = new Intent(this, MainActivity.class).putExtra("ir", "sonando").addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        sesion.setSessionActivity(PendingIntent.getActivity(this, 1, abrir, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        sesion.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        primerPlano();
        String a = intent == null ? null : intent.getAction();
        if (A_COLA.equals(a) && colaNueva != null) {
            aleatorio = mezclaNueva;
            cargar(colaNueva, inicioNuevo, posNueva);
            colaNueva = null;
        } else if (A_ALTERNAR.equals(a)) alternar();
        else if (A_SIG.equals(a)) siguiente(true);
        else if (A_ANT.equals(a)) anterior();
        else if (A_CERRAR.equals(a)) cerrar();
        else if (cola.isEmpty()) cerrar();
        return START_NOT_STICKY;
    }

    @Override public IBinder onBind(Intent i) { return null; }

    @Override
    public void onTaskRemoved(Intent root) {
        // Si cierras la app desde recientes estando en pausa, se va también la notificación.
        if (!sonando) cerrar();
    }

    @Override
    public void onDestroy() {
        soltar();
        if (sesion != null) sesion.release();
        vivo = null;
        PistaWidget.refrescar(this, null, null, false, null);
        avisar();
        super.onDestroy();
    }

    // ---------- la cola ----------

    private static Tema leerTema(JSONObject o) {
        if (o == null || Musica.uriSegura(o.optString("uri")) == null) return null;
        Tema t = new Tema();
        t.key = o.optString("key");
        t.uri = o.optString("uri");
        t.titulo = o.optString("titulo", "Canción");
        t.artista = o.optString("artista", "");
        t.vol = o.optString("vol");
        t.id = o.optLong("id");
        t.dur = o.optLong("dur");
        return t;
    }

    private void cargar(JSONArray temas, int inicio, long pos) {
        cola.clear();
        for (int i = 0; i < temas.length(); i++) {
            Tema t = leerTema(temas.optJSONObject(i));
            if (t != null) cola.add(t);
        }
        if (cola.isEmpty()) { cerrar(); return; }
        int ini = Math.max(0, Math.min(inicio, cola.size() - 1));
        rehacerOrden(ini);
        abrir(pos);
    }

    private void rehacerOrden(int primero) {
        int n = cola.size();
        orden = new int[n];
        if (!aleatorio) {
            for (int i = 0; i < n; i++) orden[i] = i;
            paso = primero;
            return;
        }
        List<Integer> resto = new ArrayList<>();
        for (int i = 0; i < n; i++) if (i != primero) resto.add(i);
        Collections.shuffle(resto, new Random());
        orden[0] = primero;
        for (int i = 0; i < resto.size(); i++) orden[i + 1] = resto.get(i);
        paso = 0;
    }

    private Tema actual() {
        if (paso < 0 || paso >= orden.length) return null;
        int i = orden[paso];
        return i < cola.size() ? cola.get(i) : null;
    }

    private void abrir(long pos) {
        Tema t = actual();
        if (t == null) return;
        soltarReproductor();
        listo = false;
        quieto = false;
        buscarAl = pos > 0 ? pos : -1;
        mp = new MediaPlayer();
        mp.setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build());
        mp.setWakeMode(this, PowerManager.PARTIAL_WAKE_LOCK);
        mp.setOnPreparedListener(p -> {
            listo = true;
            if (buscarAl > 0) { p.seekTo((int) buscarAl); buscarAl = -1; }
            if (quieto) { quieto = false; sonando = false; }
            else if (pedirFoco()) { p.start(); sonando = true; registrarRuido(true); }
            else sonando = false;
            actualizar();
        });
        mp.setOnCompletionListener(p -> {
            if (dormirAlFinal) {
                dormirAlFinal = false;
                siguiente(false);
                quieto = true;
                sonando = false;
                registrarRuido(false);
                actualizar();
                return;
            }
            if (repetir == 2) { p.seekTo(0); p.start(); return; }
            siguiente(false);
        });
        mp.setOnErrorListener((p, w, x) -> {
            listo = false;
            sonando = false;
            avisarError();
            main.postDelayed(() -> siguiente(false), 600);
            return true;
        });
        try {
            mp.setDataSource(this, Uri.parse(t.uri));
            mp.prepareAsync();
        } catch (Exception e) {
            avisarError();
            main.postDelayed(() -> siguiente(false), 600);
        }
        sonando = true; // se muestra como sonando mientras carga
        actualizar();
    }

    private int errores = 0;

    private void avisarError() {
        errores++;
        if (errores > Math.max(3, cola.size())) { errores = 0; pausarSinPerder(); }
    }

    void alternar() { if (sonando) pausar(); else reanudar(); }

    void reanudar() {
        if (mp == null) { if (actual() != null) abrir(0); return; }
        if (!listo) { quieto = false; sonando = true; actualizar(); return; }
        if (!pedirFoco()) return;
        mp.start();
        sonando = true;
        pausaPorFoco = false;
        registrarRuido(true);
        actualizar();
    }

    void pausar() {
        if (mp != null && listo && mp.isPlaying()) mp.pause();
        if (!listo) quieto = true;
        sonando = false;
        registrarRuido(false);
        actualizar();
    }

    private void pausarSinPerder() {
        sonando = false;
        registrarRuido(false);
        actualizar();
    }

    void siguiente(boolean aMano) {
        if (orden.length == 0) return;
        errores = aMano ? 0 : errores;
        if (paso + 1 < orden.length) { paso++; abrir(0); return; }
        if (repetir == 1 || aMano) {
            if (aleatorio) rehacerOrden(orden[(int) (Math.random() * orden.length)]);
            else paso = 0;
            abrir(0);
            return;
        }
        // terminó la lista: vuelve a la primera y queda en pausa
        paso = 0;
        abrir(0);
        quieto = true;
        sonando = false;
        registrarRuido(false);
        actualizar();
    }

    void anterior() {
        if (mp != null && listo && mp.getCurrentPosition() > 3500) { saltar(0); return; }
        if (paso > 0) paso--;
        else if (repetir == 1) paso = orden.length - 1;
        abrir(0);
    }

    void saltar(long ms) {
        if (mp == null) return;
        if (!listo) { buscarAl = ms; return; }
        mp.seekTo((int) Math.max(0, ms));
        actualizar();
    }

    void ponerAleatorio(boolean on) {
        if (aleatorio == on) return;
        aleatorio = on;
        int i = orden.length == 0 ? 0 : orden[Math.max(0, paso)];
        rehacerOrden(i);
        if (!on) paso = i;
        avisar();
    }

    void ponerRepetir(int r) { repetir = Math.max(0, Math.min(2, r)); avisar(); }

    /** Ir directo a una canción de la cola que ya suena. */
    void irA(String key) {
        for (int p = 0; p < orden.length; p++) {
            Tema t = cola.get(orden[p]);
            if (t.key.equals(key)) { paso = p; abrir(0); return; }
        }
    }

    /** "despues" = suena a continuación; "final" = al final de la cola. */
    void encolar(JSONObject o, boolean despues) {
        Tema t = leerTema(o);
        if (t == null) return;
        if (actual() == null) {
            JSONArray a = new JSONArray();
            a.put(o);
            cargar(a, 0, 0);
            return;
        }
        int idx = -1;
        for (int i = 0; i < cola.size(); i++) if (cola.get(i).key.equals(t.key)) { idx = i; break; }
        if (idx < 0) { cola.add(t); idx = cola.size() - 1; }
        if (idx == orden[paso]) return; // ya está sonando
        List<Integer> l = new ArrayList<>();
        for (int x : orden) l.add(x);
        int quitado = l.indexOf(idx);
        if (quitado >= 0) { l.remove(quitado); if (quitado < paso) paso--; }
        if (despues) l.add(paso + 1, idx); else l.add(idx);
        orden = new int[l.size()];
        for (int i = 0; i < l.size(); i++) orden[i] = l.get(i);
        avisar();
    }

    /** Lo que viene después de la canción actual (hasta 60). */
    static String proximas() {
        Reproductor r = vivo;
        JSONArray a = new JSONArray();
        if (r == null) return a.toString();
        for (int p = r.paso + 1; p < r.orden.length && a.length() < 60; p++) {
            Tema t = r.cola.get(r.orden[p]);
            JSONObject o = new JSONObject();
            try { o.put("key", t.key).put("titulo", t.titulo).put("artista", t.artista).put("vol", t.vol).put("id", t.id).put("dur", t.dur); } catch (Exception ignored) {}
            a.put(o);
        }
        return a.toString();
    }

    // ---------- temporizador para dormir ----------

    private long dormirAl = 0;         // hora en que se pausa, 0 = apagado
    private boolean dormirAlFinal = false; // pausar al terminar la canción
    private final Runnable dormir = () -> { dormirAl = 0; pausar(); };

    /** ms > 0: pausa en ese tiempo; -1: al terminar la canción; 0: apagar. */
    void temporizador(long ms) {
        main.removeCallbacks(dormir);
        dormirAl = 0;
        dormirAlFinal = false;
        if (ms > 0) { dormirAl = System.currentTimeMillis() + ms; main.postDelayed(dormir, ms); }
        else if (ms < 0) dormirAlFinal = true;
        avisar();
    }

    void cerrar() {
        main.removeCallbacks(dormir);
        pausar();
        soltar();
        stopForeground(STOP_FOREGROUND_REMOVE);
        stopSelf();
    }

    // ---------- audio ----------

    private boolean pedirFoco() {
        if (foco == null) {
            foco = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
                    .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_MEDIA).setContentType(AudioAttributes.CONTENT_TYPE_MUSIC).build())
                    .setOnAudioFocusChangeListener(this)
                    .setWillPauseWhenDucked(false)
                    .build();
        }
        return am.requestAudioFocus(foco) == AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
    }

    @Override
    public void onAudioFocusChange(int f) {
        if (mp == null) return;
        switch (f) {
            case AudioManager.AUDIOFOCUS_LOSS:
                pausaPorFoco = false;
                pausar();
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT:
                if (sonando) { pausar(); pausaPorFoco = true; }
                break;
            case AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK:
                if (listo) mp.setVolume(0.25f, 0.25f);
                break;
            case AudioManager.AUDIOFOCUS_GAIN:
                if (listo) mp.setVolume(1f, 1f);
                if (pausaPorFoco) { pausaPorFoco = false; reanudar(); }
                break;
        }
    }

    private void registrarRuido(boolean on) {
        if (on && !ruidoRegistrado) {
            registerReceiver(ruido, new IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY));
            ruidoRegistrado = true;
        } else if (!on && ruidoRegistrado) {
            try { unregisterReceiver(ruido); } catch (Exception ignored) {}
            ruidoRegistrado = false;
        }
    }

    private void soltarReproductor() {
        if (mp != null) {
            try { mp.reset(); } catch (Exception ignored) {}
            mp.release();
            mp = null;
        }
        listo = false;
    }

    private void soltar() {
        soltarReproductor();
        registrarRuido(false);
        if (foco != null) am.abandonAudioFocusRequest(foco);
    }

    // ---------- estado, sesión y notificación ----------

    long posicion() {
        try { return mp != null && listo ? mp.getCurrentPosition() : Math.max(0, buscarAl); } catch (Exception e) { return 0; }
    }

    long duracion() {
        try { if (mp != null && listo) return mp.getDuration(); } catch (Exception ignored) {}
        Tema t = actual();
        return t == null ? 0 : t.dur;
    }

    static String estado() {
        Reproductor r = vivo;
        JSONObject o = new JSONObject();
        try {
            if (r == null || r.actual() == null) return o.put("activo", false).toString();
            Tema t = r.actual();
            o.put("activo", true).put("key", t.key).put("titulo", t.titulo).put("artista", t.artista)
                    .put("vol", t.vol).put("id", t.id).put("uri", t.uri)
                    .put("pos", r.posicion()).put("dur", r.duracion()).put("sonando", r.sonando).put("cargando", !r.listo)
                    .put("aleatorio", r.aleatorio).put("repetir", r.repetir)
                    .put("lugar", r.paso + 1).put("total", r.orden.length)
                    .put("dormir", r.dormirAl > 0 ? Math.max(0, r.dormirAl - System.currentTimeMillis()) : r.dormirAlFinal ? -1 : 0);
        } catch (Exception ignored) {}
        return o.toString();
    }

    private void actualizar() {
        Tema t = actual();
        if (t != null) {
            if (!portadaDe.equals(t.key)) {
                portadaDe = t.key;
                portada = null;
                final String k = t.key;
                new Thread(() -> {
                    File f = Musica.portada(this, t.vol, t.id);
                    Bitmap b = f == null ? null : BitmapFactory.decodeFile(f.getPath());
                    main.post(() -> { if (k.equals(portadaDe)) { portada = b; chicaDe = ""; ponerDatos(); primerPlano(); refrescarWidget(); } });
                }).start();
            }
            ponerDatos();
        }
        long acciones = PlaybackState.ACTION_PLAY | PlaybackState.ACTION_PAUSE | PlaybackState.ACTION_PLAY_PAUSE
                | PlaybackState.ACTION_SKIP_TO_NEXT | PlaybackState.ACTION_SKIP_TO_PREVIOUS | PlaybackState.ACTION_SEEK_TO | PlaybackState.ACTION_STOP;
        int st = !listo && sonando ? PlaybackState.STATE_BUFFERING : sonando ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        sesion.setPlaybackState(new PlaybackState.Builder().setActions(acciones).setState(st, posicion(), sonando ? 1f : 0f).build());
        primerPlano();
        refrescarWidget();
        avisar();
    }

    private Bitmap chica;
    private String chicaDe = "";

    void refrescarWidget() {
        Tema t = actual();
        if (t == null) { PistaWidget.refrescar(this, null, null, false, null); return; }
        if (portada != null && !t.key.equals(chicaDe)) {
            int l = Math.max(portada.getWidth(), portada.getHeight());
            float k = Math.min(1f, 256f / l);
            chica = k < 1f ? Bitmap.createScaledBitmap(portada, Math.round(portada.getWidth() * k), Math.round(portada.getHeight() * k), true) : portada;
            chicaDe = t.key;
        }
        PistaWidget.refrescar(this, t.titulo, t.artista, sonando, portada != null && t.key.equals(chicaDe) ? chica : null);
    }

    /** Cambiaste la portada o el nombre: se vuelve a leer. */
    void refrescarTema(String key, String titulo, String artista) {
        for (Tema t : cola) if (t.key.equals(key)) {
            if (titulo != null && !titulo.isEmpty()) t.titulo = titulo;
            if (artista != null) t.artista = artista;
        }
        portadaDe = "";
        chicaDe = "";
        actualizar();
    }

    private void ponerDatos() {
        Tema t = actual();
        if (t == null) return;
        MediaMetadata.Builder m = new MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, t.titulo)
                .putString(MediaMetadata.METADATA_KEY_ARTIST, t.artista)
                .putLong(MediaMetadata.METADATA_KEY_DURATION, duracion());
        if (portada != null) m.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, portada);
        sesion.setMetadata(m.build());
    }

    private PendingIntent accion(String a, int req) {
        return PendingIntent.getService(this, req, new Intent(this, Reproductor.class).setAction(a), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    private void primerPlano() {
        Tema t = actual();
        Notification.Builder b = new Notification.Builder(this, CANAL)
                .setSmallIcon(R.drawable.ic_notif)
                .setContentTitle(t == null ? "Project Sound" : t.titulo)
                .setContentText(t == null ? "" : (t.artista.isEmpty() ? "Tu música" : t.artista))
                .setContentIntent(sesion.getController().getSessionActivity())
                .setDeleteIntent(accion(A_CERRAR, 5))
                .setVisibility(Notification.VISIBILITY_PUBLIC)
                .setColor(0xFFD4AE63)
                .setOngoing(sonando)
                .setShowWhen(false)
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_previous, "Anterior", accion(A_ANT, 2)).build())
                .addAction(new Notification.Action.Builder(sonando ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, sonando ? "Pausa" : "Reproducir", accion(A_ALTERNAR, 3)).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_media_next, "Siguiente", accion(A_SIG, 4)).build())
                .addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_close_clear_cancel, "Cerrar", accion(A_CERRAR, 6)).build())
                .setStyle(new Notification.MediaStyle().setMediaSession(sesion.getSessionToken()).setShowActionsInCompactView(0, 1, 2));
        if (portada != null) b.setLargeIcon(portada);
        Notification n = b.build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(NOTIF, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(NOTIF, n);
        } catch (Exception e) {
            // Android no deja volver al primer plano desde atrás: al menos se actualiza la notificación
            try { getSystemService(NotificationManager.class).notify(NOTIF, n); } catch (Exception ignored) {}
        }
    }

    private static void avisar() {
        Runnable o = oyente;
        if (o != null) main.post(o);
    }
}
