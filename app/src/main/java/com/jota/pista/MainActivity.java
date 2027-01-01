package com.jota.pista;

import android.Manifest;
import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

/** Project Sound: las pantallas son HTML locales dentro de un WebView; Android busca, copia y reproduce tu música. */
public class MainActivity extends Activity {

    static final int BG = 0xFF0B0A0C;
    static final String HOST = "appassets.androidplatform.net";
    static final int REQ_PERMISO = 11, REQ_BORRAR = 21;
    private static final Handler main = new Handler(Looper.getMainLooper());

    WebView web;
    volatile String irA = "";
    private volatile boolean webOk = false;
    private String borrando = "";
    static final int REQ_FOTO = 31;
    private android.webkit.ValueCallback<Uri[]> elegir;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        leerIr(getIntent());
        Window w = getWindow();
        w.setStatusBarColor(BG);
        w.setNavigationBarColor(BG);
        if (Build.VERSION.SDK_INT >= 30) w.setDecorFitsSystemWindows(false);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        web = new WebView(this);
        web.setBackgroundColor(BG);
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        root.addView(web, new FrameLayout.LayoutParams(-1, -1));
        setContentView(root);

        root.setOnApplyWindowInsetsListener((v, insets) -> {
            android.graphics.Insets s = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
            android.graphics.Insets ime = insets.getInsets(WindowInsets.Type.ime());
            v.setPadding(0, s.top, 0, Math.max(s.bottom, ime.bottom));
            return insets;
        });

        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(true); // para leer la foto de portada que elijas en la galería
        s.setGeolocationEnabled(false);
        s.setSaveFormData(false);
        s.setTextZoom(100);
        s.setMediaPlaybackRequiresUserGesture(true);
        WebView.setWebContentsDebuggingEnabled(false);
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest req) {
                return !HOST.equals(req.getUrl().getHost());
            }

            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest req) {
                return serve(req.getUrl());
            }
        });
        web.setWebChromeClient(new android.webkit.WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView v, android.webkit.ValueCallback<Uri[]> cb, FileChooserParams params) {
                if (elegir != null) elegir.onReceiveValue(null);
                elegir = cb;
                Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("image/*");
                try {
                    startActivityForResult(Intent.createChooser(i, "Elegir una portada"), REQ_FOTO);
                } catch (Exception e) {
                    elegir = null;
                    return false;
                }
                return true;
            }
        });
        web.addJavascriptInterface(new Bridge(this), "PistaNativo");
        Reproductor.oyente = () -> js("window.__onSonando && window.__onSonando()");
        Voz.oyente = (j) -> js("window.__onVoz && window.__onVoz(" + JSONObject.quote(j) + ")");
        loadApp();
    }

    @Override
    protected void onNewIntent(Intent i) {
        super.onNewIntent(i);
        setIntent(i);
        leerIr(i);
        js("window.__onResume && window.__onResume()");
    }

    private void leerIr(Intent i) {
        String t = i == null ? null : i.getStringExtra("ir");
        if ("sonando".equals(t) || "continuar".equals(t)) irA = t;
    }

    // ---------- permiso para ver tu música ----------

    static String permisoMusica() {
        return Build.VERSION.SDK_INT >= 33 ? Manifest.permission.READ_MEDIA_AUDIO : Manifest.permission.READ_EXTERNAL_STORAGE;
    }

    boolean tienePermiso() {
        return checkSelfPermission(permisoMusica()) == PackageManager.PERMISSION_GRANTED;
    }

    void pedirPermiso() {
        main.post(() -> {
            if (tienePermiso()) { js("window.__onPermiso && window.__onPermiso(true)"); return; }
            boolean yaPedido = Updater.prefs(this).getBoolean("permisoPedido", false);
            if (yaPedido && !shouldShowRequestPermissionRationale(permisoMusica())) {
                // Android ya no muestra el aviso: abrimos los ajustes de la app
                toast("Toca Permisos, luego Música y audio, y elige Permitir");
                try {
                    startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())));
                } catch (Exception ignored) {}
                return;
            }
            Updater.prefs(this).edit().putBoolean("permisoPedido", true).apply();
            List<String> p = new ArrayList<>();
            p.add(permisoMusica());
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                p.add(Manifest.permission.POST_NOTIFICATIONS);
            requestPermissions(p.toArray(new String[0]), REQ_PERMISO);
        });
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] res) {
        super.onRequestPermissionsResult(req, perms, res);
        js("window.__onPermiso && window.__onPermiso(" + tienePermiso() + ")");
    }

    // ---------- buscar, copiar y quitar ----------

    void escanear(boolean todo) {
        new Thread(() -> {
            JSONArray r = todo ? Musica.todos(this) : Musica.biblioteca(this);
            js("window.__onLista && window.__onLista(" + JSONObject.quote(todo ? "todo" : "pista") + "," + JSONObject.quote(r.toString()) + ")");
        }).start();
    }

    /** Copia lo que elegiste a Música/Project Sound. Si elegiste mover, después Android te pide permiso para borrar los originales. */
    void pasar(String json) {
        new Thread(() -> {
            JSONObject pedido;
            try { pedido = new JSONObject(json); } catch (Exception e) { return; }
            JSONArray temas = pedido.optJSONArray("temas");
            boolean mover = pedido.optBoolean("mover");
            if (temas == null) return;
            JSONObject r = Musica.copiar(this, temas, (hecho, total) ->
                    js("window.__onProgreso && window.__onProgreso(" + hecho + "," + total + ")"));
            try { r.put("mover", mover); } catch (Exception ignored) {}
            js("window.__onPasado && window.__onPasado(" + JSONObject.quote(r.toString()) + ")");
            if (mover) pedirBorrar(r.optJSONArray("originales"), "mover");
        }).start();
    }

    /** Android muestra su propio aviso para confirmar el borrado; sin tu sí no se borra nada. */
    void pedirBorrar(JSONArray uris, String motivo) {
        if (uris == null || uris.length() == 0) { js("window.__onBorrado && window.__onBorrado(" + JSONObject.quote(motivo) + ",false)"); return; }
        List<Uri> lista = new ArrayList<>();
        for (int i = 0; i < uris.length(); i++) {
            Uri u = Musica.uriSegura(uris.optString(i));
            if (u != null) lista.add(u);
        }
        if (lista.isEmpty()) return;
        main.post(() -> {
            try {
                PendingIntent pi = MediaStore.createDeleteRequest(getContentResolver(), lista);
                borrando = motivo;
                startIntentSenderForResult(pi.getIntentSender(), REQ_BORRAR, null, 0, 0, 0);
            } catch (Exception e) {
                js("window.__onBorrado && window.__onBorrado(" + JSONObject.quote(motivo) + ",false)");
            }
        });
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_FOTO && elegir != null) {
            Uri u = res == RESULT_OK && data != null ? data.getData() : null;
            elegir.onReceiveValue(u == null ? null : new Uri[]{u});
            elegir = null;
            return;
        }
        if (req == REQ_BORRAR) {
            String m = borrando;
            borrando = "";
            js("window.__onBorrado && window.__onBorrado(" + JSONObject.quote(m) + "," + (res == RESULT_OK) + ")");
        }
    }

    void compartir(String uri, String titulo) {
        Uri u = Musica.uriSegura(uri);
        if (u == null) return;
        main.post(() -> {
            Intent i = new Intent(Intent.ACTION_SEND).setType("audio/mpeg")
                    .putExtra(Intent.EXTRA_STREAM, u)
                    .putExtra(Intent.EXTRA_TITLE, titulo == null ? "" : titulo)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            i.setClipData(android.content.ClipData.newRawUri(titulo, u));
            startActivity(Intent.createChooser(i, "Compartir canción").addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION));
        });
    }

    // ---------- pantallas ----------

    void loadApp() {
        webOk = false;
        main.post(() -> web.loadUrl("https://" + HOST + "/index.html"));
        if (Updater.activeWebDir(this) != null) {
            main.postDelayed(() -> {
                if (!webOk && Updater.activeWebDir(this) != null) {
                    Updater.rollback(this);
                    toast("La actualización de pantallas falló; volví a la versión anterior");
                    loadApp();
                }
            }, 12000);
        }
    }

    void webReady() { webOk = true; }

    private static WebResourceResponse vacio(int code) {
        return new WebResourceResponse("text/plain", "utf-8", code, code == 403 ? "Bloqueado" : "No existe", null, new java.io.ByteArrayInputStream(new byte[0]));
    }

    private WebResourceResponse serve(Uri uri) {
        if (!HOST.equals(uri.getHost())) return vacio(403);
        String path = uri.getPath() == null || uri.getPath().equals("/") ? "/index.html" : uri.getPath();
        if (path.contains("..")) return vacio(403);
        try {
            // /portada/<volumen>/<id>.jpg : la imagen que trae el MP3
            if (path.startsWith("/portada/")) {
                String[] p = path.substring(9).split("/");
                if (p.length != 2 || !p[0].matches("[a-z0-9_\\-]{1,40}") || !p[1].matches("\\d{1,19}\\.jpg")) return vacio(404);
                File f = Musica.portada(this, p[0], Long.parseLong(p[1].substring(0, p[1].length() - 4)));
                if (f == null) return vacio(404);
                WebResourceResponse r = new WebResourceResponse("image/jpeg", null, new FileInputStream(f));
                java.util.Map<String, String> h = new java.util.HashMap<>();
                h.put("Cache-Control", "max-age=86400");
                r.setResponseHeaders(h);
                return r;
            }
            String mime = mime(path);
            File dir = Updater.activeWebDir(this);
            InputStream in;
            if (dir != null && new File(dir, path).isFile()) in = Updater.open(new File(dir, path));
            else in = getAssets().open("www" + path);
            WebResourceResponse r = new WebResourceResponse(mime, mime.startsWith("text") || mime.contains("javascript") ? "utf-8" : null, in);
            java.util.Map<String, String> h = new java.util.HashMap<>();
            h.put("Cache-Control", "no-store");
            h.put("Content-Security-Policy", "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'none'; frame-src 'none'");
            r.setResponseHeaders(h);
            return r;
        } catch (Exception e) {
            return vacio(404);
        }
    }

    private static String mime(String p) {
        if (p.endsWith(".html")) return "text/html";
        if (p.endsWith(".js")) return "application/javascript";
        if (p.endsWith(".css")) return "text/css";
        if (p.endsWith(".woff2")) return "font/woff2";
        if (p.endsWith(".webp")) return "image/webp";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".json")) return "application/json";
        return "application/octet-stream";
    }

    // ---------- actualizaciones ----------

    /** Revisa GitHub cada 6 horas como mucho; si hay pantallas nuevas, las aplica. */
    void autoUpdate(boolean force) {
        long last = Updater.prefs(this).getLong("ultima", 0);
        if (!force && System.currentTimeMillis() - last < 6 * 3600_000L) return;
        new Thread(() -> {
            JSONObject r = Updater.check(this);
            if ("pantallas".equals(r.optString("estado"))) {
                toast("Project Sound se actualizó");
                loadApp();
            }
            js("window.__onUpdate && window.__onUpdate(" + JSONObject.quote(r.toString()) + ")");
        }).start();
    }

    void installUpdate() {
        if (!getPackageManager().canRequestPackageInstalls()) {
            toast("Permite que Project Sound instale sus actualizaciones y vuelve a tocar Instalar");
            main.post(() -> {
                try {
                    startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName())));
                } catch (Exception ignored) {}
            });
            return;
        }
        toast("Descargando la versión nueva…");
        new Thread(() -> {
            String r = Updater.installApk(this);
            if (!"ok".equals(r)) toast("No pude descargar la versión nueva. Prueba de nuevo más tarde.");
        }).start();
    }

    @Override
    protected void onResume() {
        super.onResume();
        js("window.__onResume && window.__onResume()");
        autoUpdate(false);
    }

    @Override
    protected void onDestroy() {
        Reproductor.oyente = null;
        Voz.oyente = null;
        super.onDestroy();
    }

    void js(String code) {
        main.post(() -> { if (web != null) web.evaluateJavascript(code, null); });
    }

    void toast(String msg) {
        main.post(() -> Toast.makeText(this, msg, Toast.LENGTH_LONG).show());
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        web.evaluateJavascript("window.__back ? window.__back() : false", value -> {
            if (!"true".equals(value)) moveTaskToBack(true); // la música sigue sonando
        });
    }
}
