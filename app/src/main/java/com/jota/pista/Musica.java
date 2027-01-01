package com.jota.pista;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.media.MediaMetadataRetriever;
import android.media.MediaScannerConnection;
import android.net.Uri;
import android.os.Environment;
import android.provider.MediaStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * Todo lo que toca tus archivos de música.
 * Solo lee MP3 a través del índice de Android (MediaStore), copia a Música/Project Sound
 * y nunca borra nada por su cuenta: los borrados los confirma Android con su propio aviso.
 */
final class Musica {

    /** Carpeta de tus canciones: Música/Project Sound en la memoria del teléfono. */
    static final String CARPETA = Environment.DIRECTORY_MUSIC + "/Project Sound/";

    private Musica() {}

    interface Progreso { void paso(int hecho, int total); }

    private static final String[] COLS = {
            MediaStore.Audio.Media._ID,
            MediaStore.MediaColumns.VOLUME_NAME,
            MediaStore.Audio.Media.DISPLAY_NAME,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.SIZE,
            MediaStore.MediaColumns.RELATIVE_PATH,
            MediaStore.Audio.Media.DATE_ADDED,
            MediaStore.Audio.Media.MIME_TYPE,
    };

    private static final String SOLO_MP3 =
            "(" + MediaStore.Audio.Media.MIME_TYPE + " = 'audio/mpeg' OR LOWER(" + MediaStore.Audio.Media.DISPLAY_NAME + ") LIKE '%.mp3')"
                    + " AND " + MediaStore.MediaColumns.IS_PENDING + " = 0";

    /** Todos los MP3 del teléfono, los de Project Sound marcados con enPista = true. */
    static JSONArray todos(Context c) {
        indexarNuevos(c);
        return consultar(c, SOLO_MP3, null);
    }

    /** Solo las canciones que ya están en Música/Project Sound. */
    static JSONArray biblioteca(Context c) {
        return consultar(c, SOLO_MP3 + " AND " + MediaStore.MediaColumns.RELATIVE_PATH + " LIKE ?", new String[]{CARPETA + "%"});
    }

    private static JSONArray consultar(Context c, String sel, String[] args) {
        JSONArray out = new JSONArray();
        Uri base = MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL);
        try (Cursor k = c.getContentResolver().query(base, COLS, sel, args, MediaStore.Audio.Media.DATE_ADDED + " DESC")) {
            if (k == null) return out;
            while (k.moveToNext()) {
                long id = k.getLong(0);
                String vol = k.getString(1) == null ? MediaStore.VOLUME_EXTERNAL_PRIMARY : k.getString(1);
                String nombre = k.getString(2) == null ? "" : k.getString(2);
                String titulo = k.getString(3);
                String ruta = k.getString(8) == null ? "" : k.getString(8);
                JSONObject t = new JSONObject();
                t.put("key", vol + ":" + id);
                t.put("vol", vol);
                t.put("id", id);
                t.put("uri", ContentUris.withAppendedId(MediaStore.Audio.Media.getContentUri(vol), id).toString());
                t.put("nombre", nombre);
                t.put("titulo", titulo == null || titulo.isEmpty() ? sinExtension(nombre) : titulo);
                t.put("artista", limpiarArtista(k.getString(4)));
                t.put("album", k.getString(5) == null ? "" : k.getString(5));
                t.put("dur", k.getLong(6));
                t.put("size", k.getLong(7));
                t.put("carpeta", ruta);
                t.put("fecha", k.getLong(9) * 1000L);
                t.put("enPista", ruta.startsWith(CARPETA));
                out.put(t);
            }
        } catch (Exception ignored) {}
        return out;
    }

    private static String sinExtension(String n) {
        int p = n.lastIndexOf('.');
        return p > 0 ? n.substring(0, p) : n;
    }

    private static String limpiarArtista(String a) {
        if (a == null || a.equals(MediaStore.UNKNOWN_STRING)) return "";
        return a;
    }

    /**
     * Un MP3 recién descargado puede tardar en aparecer en el índice de Android.
     * Miramos Descargas, Música y Documentos y le pedimos a Android que indexe los que falten.
     */
    private static void indexarNuevos(Context c) {
        try {
            Set<String> conocidos = new HashSet<>();
            String[] col = {MediaStore.MediaColumns.DATA};
            try (Cursor k = c.getContentResolver().query(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL), col, null, null, null)) {
                if (k != null) while (k.moveToNext()) if (k.getString(0) != null) conocidos.add(k.getString(0));
            }
            List<String> faltan = new ArrayList<>();
            for (String d : new String[]{Environment.DIRECTORY_DOWNLOADS, Environment.DIRECTORY_MUSIC, Environment.DIRECTORY_DOCUMENTS}) {
                buscar(Environment.getExternalStoragePublicDirectory(d), 0, conocidos, faltan);
            }
            if (faltan.isEmpty()) return;
            CountDownLatch listo = new CountDownLatch(faltan.size());
            MediaScannerConnection.scanFile(c, faltan.toArray(new String[0]), null, (p, u) -> listo.countDown());
            listo.await(6, TimeUnit.SECONDS);
        } catch (Exception ignored) {}
    }

    private static void buscar(File dir, int nivel, Set<String> conocidos, List<String> faltan) {
        if (dir == null || nivel > 4 || faltan.size() > 300) return;
        File[] hijos = dir.listFiles();
        if (hijos == null) return;
        for (File f : hijos) {
            if (f.getName().startsWith(".")) continue;
            if (f.isDirectory()) buscar(f, nivel + 1, conocidos, faltan);
            else if (f.getName().toLowerCase(Locale.ROOT).endsWith(".mp3") && !conocidos.contains(f.getAbsolutePath())) faltan.add(f.getAbsolutePath());
        }
    }

    /** Solo aceptamos direcciones del índice de música de Android. */
    static Uri uriSegura(String s) {
        if (s == null) return null;
        Uri u = Uri.parse(s);
        if (!ContentResolver.SCHEME_CONTENT.equals(u.getScheme()) || !MediaStore.AUTHORITY.equals(u.getAuthority())) return null;
        try { ContentUris.parseId(u); } catch (Exception e) { return null; }
        return u;
    }

    /**
     * Copia cada canción a Música/Project Sound. Devuelve cuántas se copiaron y
     * la lista de originales que se pueden borrar (solo si la copia salió entera).
     */
    static JSONObject copiar(Context c, JSONArray fuentes, Progreso prog) {
        ContentResolver cr = c.getContentResolver();
        int ok = 0, yaEstaban = 0, fallas = 0;
        JSONArray originales = new JSONArray();
        JSONArray copiadas = new JSONArray();
        Set<String> enPista = new HashSet<>();
        JSONArray bib = biblioteca(c);
        for (int i = 0; i < bib.length(); i++) {
            JSONObject t = bib.optJSONObject(i);
            enPista.add(t.optString("nombre").toLowerCase(Locale.ROOT) + "|" + t.optLong("size"));
        }
        int total = fuentes.length();
        for (int i = 0; i < total; i++) {
            if (prog != null) prog.paso(i, total);
            JSONObject f = fuentes.optJSONObject(i);
            Uri src = f == null ? null : uriSegura(f.optString("uri"));
            if (src == null) { fallas++; continue; }
            String nombre = nombreSeguro(f.optString("nombre"));
            long size = f.optLong("size");
            if (enPista.contains(nombre.toLowerCase(Locale.ROOT) + "|" + size)) {
                yaEstaban++;
                originales.put(src.toString());
                copiadas.put(f.optString("key"));
                continue;
            }
            ContentValues v = new ContentValues();
            v.put(MediaStore.Audio.Media.DISPLAY_NAME, nombre);
            v.put(MediaStore.Audio.Media.MIME_TYPE, "audio/mpeg");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, CARPETA);
            v.put(MediaStore.MediaColumns.IS_PENDING, 1);
            Uri dst = null;
            try {
                dst = cr.insert(MediaStore.Audio.Media.getContentUri(MediaStore.VOLUME_EXTERNAL_PRIMARY), v);
                if (dst == null) throw new Exception("sin destino");
                long copiados = 0;
                try (InputStream in = cr.openInputStream(src); OutputStream o = cr.openOutputStream(dst, "w")) {
                    if (in == null || o == null) throw new Exception("sin acceso");
                    byte[] buf = new byte[65536];
                    int n;
                    while ((n = in.read(buf)) > 0) { o.write(buf, 0, n); copiados += n; }
                }
                if (size > 0 && copiados != size) throw new Exception("copia incompleta");
                ContentValues fin = new ContentValues();
                fin.put(MediaStore.MediaColumns.IS_PENDING, 0);
                cr.update(dst, fin, null, null);
                enPista.add(nombre.toLowerCase(Locale.ROOT) + "|" + size);
                originales.put(src.toString());
                copiadas.put(f.optString("key"));
                ok++;
            } catch (Exception e) {
                fallas++;
                if (dst != null) try { cr.delete(dst, null, null); } catch (Exception ignored) {}
            }
        }
        if (prog != null) prog.paso(total, total);
        JSONObject r = new JSONObject();
        try {
            r.put("copiadas", ok).put("yaEstaban", yaEstaban).put("fallas", fallas)
                    .put("originales", originales).put("keys", copiadas);
        } catch (Exception ignored) {}
        return r;
    }

    private static String nombreSeguro(String n) {
        String s = n == null ? "" : n.replaceAll("[\\\\/:*?\"<>|\\u0000-\\u001f]", " ").trim();
        if (s.isEmpty()) s = "Cancion";
        if (!s.toLowerCase(Locale.ROOT).endsWith(".mp3")) s += ".mp3";
        return s;
    }

    /** Portada guardada dentro del MP3 (Suno la incluye), achicada y guardada para no leerla cada vez. */
    /** Portada que elegiste tú para una canción (queda en la memoria privada de la app). */
    static File propia(Context c, String vol, long id) {
        return new File(new File(c.getFilesDir(), "portadas_propias"), vol + "_" + id + ".jpg");
    }

    static boolean guardarPropia(Context c, String vol, long id, byte[] jpg) {
        try {
            Bitmap bm = achicar(jpg, 800);
            if (bm == null) return false;
            File f = propia(c, vol, id);
            //noinspection ResultOfMethodCallIgnored
            f.getParentFile().mkdirs();
            try (FileOutputStream o = new FileOutputStream(f)) { bm.compress(Bitmap.CompressFormat.JPEG, 88, o); }
            return true;
        } catch (Exception e) { return false; }
    }

    static File portada(Context c, String vol, long id) {
        File p = propia(c, vol, id);
        if (p.isFile()) return p;
        File dir = new File(c.getCacheDir(), "portadas");
        File f = new File(dir, vol + "_" + id + ".jpg");
        File nada = new File(dir, vol + "_" + id + ".no");
        if (f.isFile()) return f;
        if (nada.isFile()) return null;
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        MediaMetadataRetriever r = new MediaMetadataRetriever();
        try {
            r.setDataSource(c, ContentUris.withAppendedId(MediaStore.Audio.Media.getContentUri(vol), id));
            byte[] b = r.getEmbeddedPicture();
            if (b == null) { //noinspection ResultOfMethodCallIgnored
                nada.createNewFile(); return null; }
            Bitmap bm = achicar(b, 640);
            if (bm == null) return null;
            try (FileOutputStream o = new FileOutputStream(f)) { bm.compress(Bitmap.CompressFormat.JPEG, 86, o); }
            return f;
        } catch (Exception e) {
            return null;
        } finally {
            try { r.release(); } catch (Exception ignored) {}
        }
    }

    static Bitmap achicar(byte[] b, int max) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(b, 0, b.length, o);
        int lado = Math.max(o.outWidth, o.outHeight);
        if (lado <= 0) return null;
        int s = 1;
        while (lado / (s * 2) >= max) s *= 2;
        o = new BitmapFactory.Options();
        o.inSampleSize = s;
        Bitmap bm = BitmapFactory.decodeByteArray(b, 0, b.length, o);
        if (bm == null) return null;
        int l = Math.max(bm.getWidth(), bm.getHeight());
        if (l <= max) return bm;
        float k = (float) max / l;
        return Bitmap.createScaledBitmap(bm, Math.round(bm.getWidth() * k), Math.round(bm.getHeight() * k), true);
    }
}
