/* Project Sound: pone cada línea de la letra en el segundo en que la cantas.
   El teléfono escucha la canción (Voz.java) y devuelve cada palabra que oyó con su segundo.
   Aquí se emparejan esas palabras con las de tu letra, aunque el reconocedor se equivoque en algunas,
   y cada línea toma el segundo de su primera palabra. */
(function () {
  "use strict";

  const norm = (w) => String(w).toLowerCase().replace(/ñ/g, "~").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/~/g, "ñ").replace(/[^a-z0-9ñ]/g, "");

  /** Las líneas de la letra (sin los títulos como [Coro]), en el mismo orden que las muestra la app. */
  function lineas(texto) {
    const out = [];
    for (const l0 of String(texto || "").split("\n")) {
      let s = l0.trim();
      const lrc = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*/.exec(s);
      if (lrc) s = s.slice(lrc[0].length);
      if (!s || /^\[.*\]$/.test(s)) continue;
      out.push(s);
    }
    return out;
  }

  function parecido(a, b) {
    if (a === b) return 1;
    if (!a || !b || Math.abs(a.length - b.length) > 3) return 0;
    const m = a.length, n = b.length;
    let prev = new Array(n + 1), cur = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      cur[0] = i;
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      [prev, cur] = [cur, prev];
    }
    return 1 - prev[n] / Math.max(m, n);
  }

  /**
   * palabras = [[segundo, "palabra"], ...] de lo que oyó el teléfono.
   * Devuelve los ms de inicio de cada línea, o null si casi nada coincide.
   */
  function alinear(texto, palabras) {
    const ls = lineas(texto);
    if (!ls.length || !palabras || !palabras.length) return null;
    const W = [];                                  // palabras de la letra: [línea, normalizada]
    ls.forEach((l, i) => l.split(/\s+/).forEach((w) => { const n = norm(w); if (n) W.push([i, n]); }));
    const A = W.map((w) => w[1]), B = palabras.map((p) => norm(p[1]));
    const n = A.length, m = B.length;
    // alineación global: premia palabras parecidas, castiga saltos
    const cache = new Map();
    const sim = (i, j) => { const k = A[i] + "|" + B[j]; let v = cache.get(k); if (v === undefined) { v = parecido(A[i], B[j]); cache.set(k, v); } return v; };
    const D = new Float32Array((n + 1) * (m + 1)), K = new Uint8Array((n + 1) * (m + 1));
    const at = (i, j) => i * (m + 1) + j;
    for (let i = 1; i <= n; i++) { D[at(i, 0)] = -0.6 * i; K[at(i, 0)] = 1; }
    for (let j = 1; j <= m; j++) { D[at(0, j)] = -0.35 * j; K[at(0, j)] = 2; }
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        const d = D[at(i - 1, j - 1)] + sim(i - 1, j - 1) * 2 - 0.9, u = D[at(i - 1, j)] - 0.6, l = D[at(i, j - 1)] - 0.35;
        if (d >= u && d >= l) { D[at(i, j)] = d; K[at(i, j)] = 0; }
        else if (u >= l) { D[at(i, j)] = u; K[at(i, j)] = 1; }
        else { D[at(i, j)] = l; K[at(i, j)] = 2; }
      }
    }
    const T = new Array(n).fill(null);
    let i = n, j = m, iguales = 0;
    while (i > 0 && j > 0) {
      const k = K[at(i, j)];
      if (k === 0) { if (sim(i - 1, j - 1) > 0.5) { T[i - 1] = palabras[j - 1][0]; iguales++; } i--; j--; }
      else if (k === 1) i--;
      else j--;
    }
    if (iguales < Math.max(4, n * 0.25)) return null;
    // palabras sin pareja: entre sus vecinas
    const ok = [];
    T.forEach((t, k) => { if (t != null) ok.push(k); });
    for (let k = 0; k < n; k++) {
      if (T[k] != null) continue;
      let a = -1, b = -1;
      for (const q of ok) { if (q < k) a = q; else { b = q; break; } }
      if (a >= 0 && b >= 0) T[k] = T[a] + (T[b] - T[a]) * (k - a) / (b - a);
      else if (a >= 0) T[k] = T[a] + 0.3 * (k - a);
      else T[k] = Math.max(0, T[b] - 0.3 * (b - k));
    }
    const res = new Array(ls.length).fill(null);
    W.forEach((w, k) => { if (res[w[0]] == null) res[w[0]] = T[k]; });
    for (let k = 0; k < res.length; k++) if (res[k] == null) res[k] = k ? res[k - 1] + 1 : 0;
    for (let k = 1; k < res.length; k++) if (res[k] < res[k - 1]) res[k] = res[k - 1];
    return res.map((t) => Math.max(0, Math.round(t * 1000) - 150));
  }

  window.Sincro = { alinear, lineas };
})();
