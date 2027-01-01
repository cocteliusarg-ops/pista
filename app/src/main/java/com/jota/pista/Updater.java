package com.jota.pista;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.os.Build;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

/**
 * Actualizaciones desde GitHub.
 * Pantallas nuevas: se bajan, se comprueba su firma y se aplican sin instalar nada.
 * Cambios de Android: se baja el APK y Android lo instala encima (verifica que la firma sea la misma).
 * Solo habla con GitHub; tu música nunca sale del teléfono.
 */
final class Updater {

    static final String REPO = "cocteliusarg-ops/pista";
    private static final String LATEST = "https://api.github.com/repos/" + REPO + "/releases/latest";
    private static final int MAX_BYTES = 30 * 1024 * 1024;

    private Updater() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("actualizar", Context.MODE_PRIVATE);
    }

    static int appRun(Context c) {
        try {
            PackageInfo p = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return (int) (Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode);
        } catch (Exception e) { return 0; }
    }

    static String appVersion(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; }
        catch (Exception e) { return "?"; }
    }

    /** Carpeta de las pantallas descargadas que están activas, o null para usar las del APK. */
    static File activeWebDir(Context c) {
        int run = prefs(c).getInt("web", 0);
        if (run <= appRun(c)) return null; // el APK ya trae algo igual o más nuevo
        File d = new File(c.getFilesDir(), "pantallas/" + run);
        return new File(d, "index.html").exists() ? d : null;
    }

    static int webRun(Context c) {
        return activeWebDir(c) == null ? appRun(c) : prefs(c).getInt("web", 0);
    }

    /** Si las pantallas nuevas no arrancan, se vuelve a las del APK y no se intenta más esa versión. */
    static void rollback(Context c) {
        int bad = prefs(c).getInt("web", 0);
        prefs(c).edit().putInt("web", 0).putInt("malas", bad).apply();
    }

    static String readAsset(Context c, String name) {
        try (InputStream in = c.getAssets().open(name)) {
            return new String(readAll(in, 1 << 20), StandardCharsets.UTF_8).trim();
        } catch (Exception e) { return ""; }
    }

    /**
     * Busca la versión nueva y, si son solo pantallas, las deja listas.
     * Devuelve {"estado": "al_dia" | "pantallas" | "apk" | "error", ...}
     */
    static JSONObject check(Context c) {
        JSONObject out = new JSONObject();
        try {
            prefs(c).edit().putLong("ultima", System.currentTimeMillis()).apply();
            JSONObject rel = new JSONObject(new String(get(LATEST, 1 << 20), StandardCharsets.UTF_8));
            JSONArray assets = rel.getJSONArray("assets");
            String updUrl = assetUrl(assets, "update.json");
            if (updUrl == null) return out.put("estado", "al_dia");
            JSONObject upd = new JSONObject(new String(get(updUrl, 1 << 16), StandardCharsets.UTF_8));
            int run = upd.getInt("run");
            out.put("version", upd.optString("version"));
            int mine = Math.max(appRun(c), webRun(c));
            if (run <= mine || run == prefs(c).getInt("malas", -1)) return out.put("estado", "al_dia");

            String nativeHash = upd.optString("nativeHash");
            if (!nativeHash.equals(readAsset(c, "native.txt"))) {
                String apk = assetUrl(assets, upd.optString("apk"));
                if (apk == null) return out.put("estado", "al_dia");
                prefs(c).edit().putString("apkUrl", apk).putString("apkVersion", upd.optString("version")).apply();
                return out.put("estado", "apk");
            }

            String wwwUrl = assetUrl(assets, upd.optString("www"));
            String sigUrl = assetUrl(assets, upd.optString("sig"));
            if (wwwUrl == null || sigUrl == null) return out.put("estado", "al_dia");
            byte[] zip = get(wwwUrl, MAX_BYTES);
            byte[] sig = get(sigUrl, 4096);
            if (!verify(c, zip, sig)) return out.put("estado", "error").put("motivo", "firma");
            File dest = new File(c.getFilesDir(), "pantallas/" + run);
            deleteDir(dest);
            unzip(zip, dest);
            if (!new File(dest, "index.html").exists()) return out.put("estado", "error").put("motivo", "zip");
            prefs(c).edit().putInt("web", run).apply();
            cleanOld(c, run);
            return out.put("estado", "pantallas");
        } catch (Exception e) {
            try { out.put("estado", "error").put("motivo", "red"); } catch (Exception ignored) {}
            return out;
        }
    }

    static boolean verify(Context c, byte[] data, byte[] sig) {
        try {
            String b64 = readAsset(c, "llave_pantallas.pub");
            if (b64.isEmpty()) return false;
            PublicKey pk = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(Base64.decode(b64, Base64.DEFAULT)));
            Signature s = Signature.getInstance("SHA256withECDSA");
            s.initVerify(pk);
            s.update(data);
            return s.verify(sig);
        } catch (Exception e) { return false; }
    }

    // ---------- instalar APK ----------

    static final String ACTION_INSTALADO = "com.jota.pista.INSTALADO";

    /** Baja el APK nuevo y le pide a Android que lo instale encima. */
    static String installApk(Context c) {
        String url = prefs(c).getString("apkUrl", null);
        if (url == null) return "sin_version";
        if (Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) return "permiso";
        try {
            byte[] apk = get(url, MAX_BYTES * 2);
            PackageInstaller pi = c.getPackageManager().getPackageInstaller();
            PackageInstaller.SessionParams p = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
            p.setAppPackageName(c.getPackageName());
            int id = pi.createSession(p);
            try (PackageInstaller.Session s = pi.openSession(id)) {
                try (OutputStream o = s.openWrite("pista.apk", 0, apk.length)) {
                    o.write(apk);
                    s.fsync(o);
                }
                Intent i = new Intent(c, InstallResult.class).setAction(ACTION_INSTALADO);
                int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
                PendingIntent cb = PendingIntent.getBroadcast(c, 77, i, flags);
                s.commit(cb.getIntentSender());
            }
            return "ok";
        } catch (Exception e) {
            return "error";
        }
    }

    /** Android avisa aquí: si hace falta tu confirmación, abre la pantalla de instalar. */
    public static class InstallResult extends BroadcastReceiver {
        @Override
        public void onReceive(Context c, Intent intent) {
            int st = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
            if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                Intent confirm;
                if (Build.VERSION.SDK_INT >= 33) confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent.class);
                else confirm = legacyIntent(intent);
                if (confirm != null) {
                    confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    try { c.startActivity(confirm); } catch (Exception ignored) {}
                }
            }
        }

        @SuppressWarnings("deprecation")
        private static Intent legacyIntent(Intent i) { return i.getParcelableExtra(Intent.EXTRA_INTENT); }
    }

    // ---------- utilidades ----------

    private static String assetUrl(JSONArray assets, String name) {
        if (name == null || name.isEmpty()) return null;
        for (int i = 0; i < assets.length(); i++) {
            JSONObject a = assets.optJSONObject(i);
            if (a != null && name.equals(a.optString("name"))) return a.optString("browser_download_url", null);
        }
        return null;
    }

    private static byte[] get(String url, int max) throws Exception {
        String u = url;
        for (int hop = 0; hop < 5; hop++) {
            URL parsed = new URL(u);
            if (!"https".equals(parsed.getProtocol())) throw new SecurityException("solo https");
            HttpURLConnection h = (HttpURLConnection) parsed.openConnection();
            h.setInstanceFollowRedirects(false);
            h.setConnectTimeout(15000);
            h.setReadTimeout(30000);
            h.setRequestProperty("User-Agent", "ProjectSound-app");
            h.setRequestProperty("Accept", u.contains("api.github.com") ? "application/vnd.github+json" : "*/*");
            int code = h.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = h.getHeaderField("Location");
                h.disconnect();
                if (loc == null) throw new Exception("sin destino");
                u = new URL(parsed, loc).toString();
                continue;
            }
            if (code != 200) { h.disconnect(); throw new Exception("http " + code); }
            try (InputStream in = h.getInputStream()) { return readAll(in, max); }
            finally { h.disconnect(); }
        }
        throw new Exception("demasiadas redirecciones");
    }

    private static byte[] readAll(InputStream in, int max) throws Exception {
        ByteArrayOutputStream b = new ByteArrayOutputStream();
        byte[] buf = new byte[16384];
        int n;
        while ((n = in.read(buf)) > 0) {
            b.write(buf, 0, n);
            if (b.size() > max) throw new Exception("archivo demasiado grande");
        }
        return b.toByteArray();
    }

    private static void unzip(byte[] zip, File dest) throws Exception {
        String root = dest.getCanonicalPath() + File.separator;
        //noinspection ResultOfMethodCallIgnored
        dest.mkdirs();
        try (ZipInputStream z = new ZipInputStream(new java.io.ByteArrayInputStream(zip))) {
            ZipEntry e;
            byte[] buf = new byte[16384];
            while ((e = z.getNextEntry()) != null) {
                File f = new File(dest, e.getName());
                if (!f.getCanonicalPath().startsWith(root)) throw new SecurityException("ruta no permitida");
                if (e.isDirectory()) { //noinspection ResultOfMethodCallIgnored
                    f.mkdirs(); continue; }
                //noinspection ResultOfMethodCallIgnored
                f.getParentFile().mkdirs();
                try (FileOutputStream o = new FileOutputStream(f)) {
                    int n;
                    while ((n = z.read(buf)) > 0) o.write(buf, 0, n);
                }
            }
        }
    }

    private static void cleanOld(Context c, int keep) {
        File base = new File(c.getFilesDir(), "pantallas");
        File[] all = base.listFiles();
        if (all == null) return;
        for (File f : all) if (!f.getName().equals(String.valueOf(keep))) deleteDir(f);
    }

    private static void deleteDir(File f) {
        if (f == null || !f.exists()) return;
        File[] kids = f.listFiles();
        if (kids != null) for (File k : kids) deleteDir(k);
        //noinspection ResultOfMethodCallIgnored
        f.delete();
    }

    static InputStream open(File f) throws Exception { return new FileInputStream(f); }
}
