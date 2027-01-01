package com.jota.pista;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

import org.json.JSONArray;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStreamReader;
import java.nio.FloatBuffer;
import java.nio.IntBuffer;
import java.nio.LongBuffer;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Reconoce la voz de una canción y da cada palabra con su segundo.
 * Usa el modelo Parakeet TDT 0.6b v3 (NVIDIA, CC-BY-4.0) exportado a ONNX por sherpa-onnx.
 * Nada de Android aquí: recibe el audio ya en 16 kHz mono.
 */
final class VozMotor implements AutoCloseable {
    static final int SR = 16000;
    private static final int NFFT = 512, WIN = 400, HOP = 160, NMEL = 128;
    private static final int DUR = 5;                 // duraciones de TDT: 0..4 cuadros

    interface Avance { void en(float fraccion); }

    private final OrtEnvironment env;
    private final OrtSession enc, dec, joi;
    private final String[] tokens;
    private final int blank;
    private final float[][] mel = filtrosMel();
    private final float[] ventana = new float[NFFT];

    VozMotor(File carpeta, int hilos) throws Exception {
        env = OrtEnvironment.getEnvironment();
        OrtSession.SessionOptions so = new OrtSession.SessionOptions();
        so.setIntraOpNumThreads(hilos);
        so.addConfigEntry("session.disable_prepacking", "1");
        enc = env.createSession(new File(carpeta, "encoder.int8.onnx").getPath(), so);
        dec = env.createSession(new File(carpeta, "decoder.int8.onnx").getPath(), so);
        joi = env.createSession(new File(carpeta, "joiner.int8.onnx").getPath(), so);
        List<String> t = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(new File(carpeta, "tokens.txt")), StandardCharsets.UTF_8))) {
            String l;
            while ((l = r.readLine()) != null) {
                if (l.isEmpty()) continue;
                int sp = l.lastIndexOf(' ');
                t.add(sp > 0 ? l.substring(0, sp) : l);
            }
        }
        tokens = t.toArray(new String[0]);
        blank = tokens.length - 1;
        int off = (NFFT - WIN) / 2;
        for (int i = 0; i < WIN; i++) ventana[off + i] = (float) (0.5 - 0.5 * Math.cos(2 * Math.PI * i / (WIN - 1)));
    }

    /** Palabras de toda la canción: [[segundo, "palabra"], ...]. Ventanas de 24 s que se pisan 6 s. */
    JSONArray palabras(float[] x, Avance av) throws Exception {
        JSONArray out = new JSONArray();
        double dur = x.length / (double) SR;
        double a = 0;
        while (a < dur - 1) {
            double b = Math.min(a + 24, dur);
            int i0 = (int) (a * SR), i1 = (int) (b * SR);
            float[] tramo = new float[i1 - i0];
            System.arraycopy(x, i0, tramo, 0, tramo.length);
            List<Object[]> ws = palabrasDe(tramo, a);
            double lo = a > 0 ? a + 3 : 0, hi = b < dur ? b - 3 : b;
            for (Object[] w : ws) {
                double t = (Double) w[0];
                if (t >= lo && t < hi) out.put(new JSONArray().put(Math.round(t * 100) / 100.0).put(w[1]));
            }
            if (av != null) av.en((float) Math.min(1, b / dur));
            a += 18;
        }
        return out;
    }

    private List<Object[]> palabrasDe(float[] x, double desde) throws Exception {
        float[][] f = rasgos(x);
        int n = f[0].length;
        float[] plano = new float[NMEL * n];
        for (int m = 0; m < NMEL; m++) System.arraycopy(f[m], 0, plano, m * n, n);
        float[][] e;
        int T;
        try (OnnxTensor in = OnnxTensor.createTensor(env, FloatBuffer.wrap(plano), new long[]{1, NMEL, n});
             OnnxTensor len = OnnxTensor.createTensor(env, LongBuffer.wrap(new long[]{n}), new long[]{1})) {
            Map<String, OnnxTensor> m = new HashMap<>();
            m.put("audio_signal", in);
            m.put("length", len);
            try (OrtSession.Result r = enc.run(m)) {
                e = ((float[][][]) r.get(0).getValue())[0];          // 1024 x T
                T = (int) ((long[]) r.get(1).getValue())[0];
            }
        }
        float[] h = new float[2 * 640], c = new float[2 * 640];
        float[][] paso = pasoDecoder(blank, h, c);
        float[] dOut = paso[0];
        h = paso[1]; c = paso[2];
        List<Object[]> palabras = new ArrayList<>();
        StringBuilder actual = null;
        double tActual = 0;
        int t = 0, seguidos = 0;
        float[] encT = new float[1024];
        while (t < T) {
            for (int k = 0; k < 1024; k++) encT[k] = e[k][t];
            float[] lg = unir(encT, dOut);
            int y = 0;
            for (int k = 1; k <= blank; k++) if (lg[k] > lg[y]) y = k;
            int d = 0;
            for (int k = 1; k < DUR; k++) if (lg[blank + 1 + k] > lg[blank + 1 + d]) d = k;
            if (y != blank) {
                String tk = tokens[y];
                double seg = desde + t * 0.08;
                boolean nueva = tk.startsWith("\u2581") || tk.startsWith(" ") || actual == null;
                if (nueva) {
                    if (actual != null && actual.length() > 0) palabras.add(new Object[]{tActual, actual.toString()});
                    actual = new StringBuilder(tk.replace("\u2581", "").trim());
                    tActual = seg;
                } else actual.append(tk);
                paso = pasoDecoder(y, h, c);
                dOut = paso[0]; h = paso[1]; c = paso[2];
                seguidos++;
            }
            if (d == 0 && (y == blank || seguidos >= 10)) d = 1;
            if (d > 0) seguidos = 0;
            t += d;
        }
        if (actual != null && actual.length() > 0) palabras.add(new Object[]{tActual, actual.toString()});
        return palabras;
    }

    private float[][] pasoDecoder(int y, float[] h, float[] c) throws Exception {
        try (OnnxTensor tg = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{y}), new long[]{1, 1});
             OnnxTensor tl = OnnxTensor.createTensor(env, IntBuffer.wrap(new int[]{1}), new long[]{1});
             OnnxTensor s1 = OnnxTensor.createTensor(env, FloatBuffer.wrap(h), new long[]{2, 1, 640});
             OnnxTensor s2 = OnnxTensor.createTensor(env, FloatBuffer.wrap(c), new long[]{2, 1, 640})) {
            Map<String, OnnxTensor> m = new HashMap<>();
            m.put("targets", tg);
            m.put("target_length", tl);
            m.put("states.1", s1);
            m.put("onnx::Slice_3", s2);
            try (OrtSession.Result r = dec.run(m)) {
                float[][][] o = (float[][][]) r.get(0).getValue();     // 1 x 640 x 1
                float[] out = new float[640];
                for (int k = 0; k < 640; k++) out[k] = o[0][k][0];
                return new float[][]{out, plano3((float[][][]) r.get(2).getValue()), plano3((float[][][]) r.get(3).getValue())};
            }
        }
    }

    private float[] unir(float[] encT, float[] dOut) throws Exception {
        try (OnnxTensor a = OnnxTensor.createTensor(env, FloatBuffer.wrap(encT), new long[]{1, 1024, 1});
             OnnxTensor b = OnnxTensor.createTensor(env, FloatBuffer.wrap(dOut), new long[]{1, 640, 1})) {
            Map<String, OnnxTensor> m = new HashMap<>();
            m.put("encoder_outputs", a);
            m.put("decoder_outputs", b);
            try (OrtSession.Result r = joi.run(m)) {
                return ((float[][][][]) r.get(0).getValue())[0][0][0];
            }
        }
    }

    private static float[] plano3(float[][][] s) {
        float[] o = new float[2 * 640];
        for (int l = 0; l < 2; l++) System.arraycopy(s[l][0], 0, o, l * 640, 640);
        return o;
    }

    // ---------- rasgos: igual que el preprocesador de NeMo ----------

    /** 128 bandas mel en log, normalizadas por banda. Devuelve [128][cuadros]. */
    float[][] rasgos(float[] x0) {
        int L = x0.length;
        float[] x = new float[L];
        if (L > 0) x[0] = x0[0];
        for (int i = 1; i < L; i++) x[i] = x0[i] - 0.97f * x0[i - 1];
        int n = 1 + L / HOP, pad = NFFT / 2;
        float[][] m = new float[NMEL][n];
        double[] re = new double[NFFT], im = new double[NFFT];
        double[] pot = new double[NFFT / 2 + 1];
        for (int f = 0; f < n; f++) {
            int ini = f * HOP - pad;
            for (int k = 0; k < NFFT; k++) {
                int i = ini + k;
                re[k] = (i >= 0 && i < L) ? x[i] * ventana[k] : 0;
                im[k] = 0;
            }
            fft(re, im);
            for (int k = 0; k <= NFFT / 2; k++) pot[k] = re[k] * re[k] + im[k] * im[k];
            for (int b = 0; b < NMEL; b++) {
                double s = 0;
                float[] w = mel[b];
                for (int k = 0; k <= NFFT / 2; k++) if (w[k] != 0) s += w[k] * pot[k];
                m[b][f] = (float) Math.log(s + 5.960464477539063E-8);
            }
        }
        for (int b = 0; b < NMEL; b++) {
            double mu = 0;
            for (int f = 0; f < n; f++) mu += m[b][f];
            mu /= n;
            double v = 0;
            for (int f = 0; f < n; f++) { double d = m[b][f] - mu; v += d * d; }
            double sd = Math.sqrt(v / Math.max(1, n - 1)) + 1e-5;
            for (int f = 0; f < n; f++) m[b][f] = (float) ((m[b][f] - mu) / sd);
        }
        return m;
    }

    private static void fft(double[] re, double[] im) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) { double t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
            for (int i = 0; i < n; i += len) {
                double cr = 1, ci = 0;
                for (int k = 0; k < len / 2; k++) {
                    int a = i + k, b = a + len / 2;
                    double xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
                    re[b] = re[a] - xr; im[b] = im[a] - xi;
                    re[a] += xr; im[a] += xi;
                    double t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
                }
            }
        }
    }

    private static double hzAMel(double f) {
        double fsp = 200.0 / 3, minHz = 1000, minMel = minHz / fsp, paso = Math.log(6.4) / 27;
        return f >= minHz ? minMel + Math.log(f / minHz) / paso : f / fsp;
    }

    private static double melAHz(double m) {
        double fsp = 200.0 / 3, minHz = 1000, minMel = minHz / fsp, paso = Math.log(6.4) / 27;
        return m >= minMel ? minHz * Math.exp(paso * (m - minMel)) : fsp * m;
    }

    /** Los mismos filtros que librosa.filters.mel(sr=16000, n_fft=512, n_mels=128, norm="slaney"). */
    static float[][] filtrosMel() {
        int nb = NFFT / 2 + 1;
        double[] fft = new double[nb];
        for (int k = 0; k < nb; k++) fft[k] = k * (SR / 2.0) / (nb - 1);
        double m0 = hzAMel(0), m1 = hzAMel(SR / 2.0);
        double[] mf = new double[NMEL + 2];
        for (int i = 0; i < NMEL + 2; i++) mf[i] = melAHz(m0 + (m1 - m0) * i / (NMEL + 1));
        float[][] w = new float[NMEL][nb];
        for (int i = 0; i < NMEL; i++) {
            double d0 = mf[i + 1] - mf[i], d1 = mf[i + 2] - mf[i + 1];
            double norma = 2.0 / (mf[i + 2] - mf[i]);
            for (int k = 0; k < nb; k++) {
                double baja = (fft[k] - mf[i]) / d0, alta = (mf[i + 2] - fft[k]) / d1;
                w[i][k] = (float) (Math.max(0, Math.min(baja, alta)) * norma);
            }
        }
        return w;
    }

    /** Lleva audio mono de cualquier frecuencia a 16 kHz, con un filtro que corta lo que no cabe. */
    static float[] a16k(float[] x, int sr) {
        if (sr == SR) return x;
        double r = (double) SR / sr;
        int n = (int) (x.length * r);
        float[] y = new float[n];
        final int ancho = 16, fases = 512, taps = 2 * ancho;
        double fc = Math.min(1.0, r) * 0.45;
        // tabla de pesos por fase: así no se calcula un seno por muestra
        float[][] tabla = new float[fases + 1][taps];
        for (int p = 0; p <= fases; p++) {
            double frac = p / (double) fases, suma = 0;
            for (int q = 0; q < taps; q++) {
                double t = frac + (ancho - 1) - q;           // distancia del centro a la muestra k0 - ancho + 1 + q
                double sinc = Math.abs(t) < 1e-9 ? 2 * fc : Math.sin(2 * Math.PI * fc * t) / (Math.PI * t);
                double w = sinc * (0.5 + 0.5 * Math.cos(Math.PI * t / ancho));
                tabla[p][q] = (float) w; suma += w;
            }
            for (int q = 0; q < taps; q++) tabla[p][q] /= (float) suma;
        }
        for (int i = 0; i < n; i++) {
            double c = i / r;
            int k0 = (int) Math.floor(c);
            float[] w = tabla[(int) Math.round((c - k0) * fases)];
            int base = k0 - ancho + 1;
            float s = 0;
            if (base >= 0 && base + taps <= x.length) for (int q = 0; q < taps; q++) s += w[q] * x[base + q];
            else for (int q = 0; q < taps; q++) { int k = base + q; if (k >= 0 && k < x.length) s += w[q] * x[k]; }
            y[i] = s;
        }
        return y;
    }

    @Override
    public void close() {
        try { enc.close(); } catch (Exception ignored) {}
        try { dec.close(); } catch (Exception ignored) {}
        try { joi.close(); } catch (Exception ignored) {}
    }
}
