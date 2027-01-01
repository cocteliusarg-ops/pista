package com.jota.pista;

import android.content.Context;
import android.net.Uri;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.Charset;
import java.nio.charset.StandardCharsets;

/**
 * Lee la letra que Suno guarda dentro del MP3 (etiqueta ID3 USLT).
 * Si el archivo trae letra con tiempos (SYLT), la devuelve como [mm:ss.cc] línea.
 */
final class Letras {
    private Letras() {}

    static String leer(Context c, Uri uri) {
        try (InputStream in = c.getContentResolver().openInputStream(uri)) {
            return in == null ? "" : leer(in);
        } catch (Exception e) {
            return "";
        }
    }

    static String leer(InputStream in) {
        try {
            byte[] h = leerN(in, 10);
            if (h.length < 10 || h[0] != 'I' || h[1] != 'D' || h[2] != '3') return "";
            int ver = h[3];
            int flags = h[5] & 0xFF;
            int tam = syncsafe(h, 6);
            if (tam <= 0 || tam > 20_000_000) return "";
            byte[] t = leerN(in, tam);
            if ((flags & 0x80) != 0 && ver < 4) t = desincronizar(t, 0, t.length);
            int p = 0;
            if ((flags & 0x40) != 0) { // cabecera extendida
                int ext = ver >= 4 ? syncsafe(t, 0) : entero(t, 0) + 4;
                p = Math.max(0, Math.min(t.length, ext));
            }
            String sinTiempos = "", conTiempos = "";
            while (p + 10 <= t.length) {
                String id = new String(t, p, 4, StandardCharsets.ISO_8859_1);
                if (id.charAt(0) == 0) break;
                int size = ver >= 4 ? syncsafe(t, p + 4) : entero(t, p + 4);
                int fflags = ((t[p + 8] & 0xFF) << 8) | (t[p + 9] & 0xFF);
                int ini = p + 10;
                if (size <= 0 || ini + size > t.length) break;
                byte[] d = java.util.Arrays.copyOfRange(t, ini, ini + size);
                if (ver >= 4 && (fflags & 0x0002) != 0) d = desincronizar(d, 0, d.length);
                if ("USLT".equals(id) && sinTiempos.isEmpty()) sinTiempos = uslt(d);
                else if ("SYLT".equals(id) && conTiempos.isEmpty()) conTiempos = sylt(d);
                p = ini + size;
            }
            String r = !conTiempos.isEmpty() ? conTiempos : sinTiempos;
            r = r.replace("\r\n", "\n").replace('\r', '\n').trim();
            return r.length() > 20000 ? r.substring(0, 20000) : r;
        } catch (Exception e) {
            return "";
        }
    }

    private static String uslt(byte[] d) {
        if (d.length < 5) return "";
        int enc = d[0];
        int p = 4; // codificación + idioma
        p = saltarTexto(d, p, enc);
        return texto(d, p, d.length, enc);
    }

    private static String sylt(byte[] d) {
        if (d.length < 7) return "";
        int enc = d[0];
        int formato = d[4]; // 2 = milisegundos
        int p = 6;
        p = saltarTexto(d, p, enc);
        StringBuilder sb = new StringBuilder();
        while (p < d.length) {
            int fin = finTexto(d, p, enc);
            String linea = texto(d, p, fin, enc).replace("\n", " ").trim();
            p = fin + anchoNulo(enc);
            if (p + 4 > d.length) break;
            long ms = entero(d, p) & 0xFFFFFFFFL;
            p += 4;
            if (formato != 2 || linea.isEmpty()) continue;
            long s = ms / 1000;
            sb.append(String.format(java.util.Locale.ROOT, "[%02d:%02d.%02d] ", s / 60, s % 60, (ms % 1000) / 10)).append(linea).append('\n');
        }
        return sb.toString();
    }

    private static int anchoNulo(int enc) { return enc == 1 || enc == 2 ? 2 : 1; }

    private static int finTexto(byte[] d, int p, int enc) {
        if (anchoNulo(enc) == 1) {
            while (p < d.length && d[p] != 0) p++;
        } else {
            while (p + 1 < d.length && !(d[p] == 0 && d[p + 1] == 0)) p += 2;
        }
        return Math.min(p, d.length);
    }

    private static int saltarTexto(byte[] d, int p, int enc) {
        return Math.min(d.length, finTexto(d, p, enc) + anchoNulo(enc));
    }

    private static String texto(byte[] d, int a, int b, int enc) {
        if (b <= a) return "";
        Charset cs = enc == 0 ? StandardCharsets.ISO_8859_1 : enc == 1 ? StandardCharsets.UTF_16 : enc == 2 ? StandardCharsets.UTF_16BE : StandardCharsets.UTF_8;
        String s = new String(d, a, b - a, cs);
        int nul = s.indexOf('\u0000');
        return nul >= 0 ? s.substring(0, nul) : s;
    }

    private static byte[] desincronizar(byte[] d, int a, int b) {
        ByteArrayOutputStream o = new ByteArrayOutputStream(b - a);
        for (int i = a; i < b; i++) {
            o.write(d[i]);
            if ((d[i] & 0xFF) == 0xFF && i + 1 < b && d[i + 1] == 0) i++;
        }
        return o.toByteArray();
    }

    private static int syncsafe(byte[] b, int o) {
        return ((b[o] & 0x7F) << 21) | ((b[o + 1] & 0x7F) << 14) | ((b[o + 2] & 0x7F) << 7) | (b[o + 3] & 0x7F);
    }

    private static int entero(byte[] b, int o) {
        return ((b[o] & 0xFF) << 24) | ((b[o + 1] & 0xFF) << 16) | ((b[o + 2] & 0xFF) << 8) | (b[o + 3] & 0xFF);
    }

    private static byte[] leerN(InputStream in, int n) throws Exception {
        byte[] b = new byte[n];
        int k = 0, r;
        while (k < n && (r = in.read(b, k, n - k)) > 0) k += r;
        return k == n ? b : java.util.Arrays.copyOf(b, k);
    }
}
