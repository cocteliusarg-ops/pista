/* Pista: tu música, toda junta. */
(() => {
  "use strict";
  const N = window.PistaNativo || simulacion();
  const enTelefono = !!window.PistaNativo;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const CORTA = 60 * 1000; // menos de un minuto: probablemente una nota de voz
  const VOZ = /(record|grabac|voice|voz|whatsapp|telegram|call|llamad|notas?\b)/i;

  // ---------- lo que se recuerda ----------
  const KEY = "pista.v1";
  let guardado = {};
  try { guardado = JSON.parse(localStorage.getItem(KEY) || "") || {}; } catch (e) {}
  if (!guardado.descartados) { try { guardado = JSON.parse(N.load() || "{}") || {}; } catch (e) { guardado = {}; } }
  const mem = {
    descartados: guardado.descartados || {}, // firma -> {titulo, nombre, carpeta, size}
    importados: guardado.importados || {},   // firma -> fecha
    orden: guardado.orden || "recientes",
  };
  function guardar() {
    const s = JSON.stringify(mem);
    try { localStorage.setItem(KEY, s); } catch (e) {}
    try { N.save(s); } catch (e) {}
  }
  const firma = (t) => (t.nombre || "").toLowerCase() + "|" + (t.size || 0);

  // ---------- estado ----------
  const st = {
    tab: "canciones",
    permiso: N.tienePermiso(),
    pista: null, todos: null, // null = todavía buscando
    buscandoTodos: false,
    sel: new Set(),
    tocadas: new Set(), // las que marcaste o desmarcaste a mano
    filtro: "",
    son: { activo: false },
    abierto: false,
    verYa: false,
    apk: "",
    mover: true,
    pasando: false,
  };

  // ---------- utilidades ----------
  function dur(ms) {
    ms = Math.max(0, Math.round((ms || 0) / 1000));
    const h = Math.floor(ms / 3600), m = Math.floor((ms % 3600) / 60), s = ms % 60;
    return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
  }
  function total(ms) {
    const min = Math.round(ms / 60000);
    if (min < 60) return `${min} min`;
    const h = Math.floor(min / 60), m = min % 60;
    return m ? `${h} h ${m} min` : `${h} h`;
  }
  const peso = (b) => b >= 1048576 ? (b / 1048576).toFixed(1).replace(".", ",") + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
  const plural = (n, a, b) => `${n} ${n === 1 ? a : b}`;
  function carpetaCorta(c) {
    const s = (c || "").replace(/\/$/, "");
    if (!s) return "Memoria";
    const p = s.split("/");
    const nombres = { Download: "Descargas", Music: "Música", Documents: "Documentos", Recordings: "Grabaciones", Ringtones: "Tonos", Notifications: "Notificaciones", Alarms: "Alarmas" };
    return p.map((x) => nombres[x] || x).slice(-2).join(" › ");
  }
  function tono(txt) {
    let h = 0;
    for (const c of String(txt)) h = (h * 31 + c.charCodeAt(0)) >>> 0;
    const paleta = [[2, 320], [18, 350], [38, 12], [350, 270], [8, 30], [330, 20], [45, 355]];
    return paleta[h % paleta.length];
  }
  function arte(t, cls = "") {
    const [a, b] = tono(t.titulo || t.nombre || "x");
    const src = t.vol && t.id != null ? (enTelefono ? `/portada/${encodeURIComponent(t.vol)}/${t.id}.jpg` : "") : "";
    return `<div class="arte ${cls}" style="--h1:${a};--h2:${b}">${src ? `<img loading="lazy" alt="" src="${src}">` : ""}</div>`;
  }
  // las portadas que no existen se quedan con el disco de colores
  document.addEventListener("load", (e) => { if (e.target.tagName === "IMG") e.target.classList.add("ok"); }, true);
  document.addEventListener("error", (e) => { if (e.target.tagName === "IMG") e.target.classList.add("sin"); }, true);

  let tt;
  function toast(msg, accion, fn) {
    const t = $("#toast");
    t.innerHTML = `<span>${esc(msg)}</span>${accion ? `<button>${esc(accion)}</button>` : ""}`;
    if (accion) t.querySelector("button").onclick = () => { t.classList.remove("on"); fn(); };
    t.classList.add("on");
    clearTimeout(tt);
    tt = setTimeout(() => t.classList.remove("on"), accion ? 5000 : 2800);
  }
  window.__toast = (m) => toast(m);
  const vibrar = (ms = 12) => { try { N.vibrate(ms); } catch (e) {} };

  const IC = {
    play: `<svg viewBox="0 0 24 24"><path d="M8 5.2v13.6c0 .8.9 1.3 1.5.8l10.2-6.8c.6-.4.6-1.2 0-1.6L9.5 4.4c-.6-.5-1.5 0-1.5.8z"/></svg>`,
    pausa: `<svg viewBox="0 0 24 24"><rect x="6" y="4.5" width="4.2" height="15" rx="1.3"/><rect x="13.8" y="4.5" width="4.2" height="15" rx="1.3"/></svg>`,
    sig: `<svg viewBox="0 0 24 24"><path d="M5 6.3v11.4c0 .7.8 1.1 1.4.7l8-5.7c.5-.4.5-1.1 0-1.4l-8-5.7C5.8 5.2 5 5.6 5 6.3z"/><rect x="16.5" y="5" width="2.8" height="14" rx="1.2"/></svg>`,
    ant: `<svg viewBox="0 0 24 24"><path d="M19 6.3v11.4c0 .7-.8 1.1-1.4.7l-8-5.7c-.5-.4-.5-1.1 0-1.4l8-5.7c.6-.4 1.4 0 1.4.7z"/><rect x="4.7" y="5" width="2.8" height="14" rx="1.2"/></svg>`,
    mezcla: `<svg viewBox="0 0 24 24"><path d="M3 7h3.5c2 0 3.3 1 4.4 2.7l2.2 4.6c1.1 1.7 2.4 2.7 4.4 2.7H21M3 17h3.5c1.4 0 2.5-.5 3.4-1.4M21 7h-3.5c-1.4 0-2.5.5-3.4 1.4M18.5 4.5L21 7l-2.5 2.5M18.5 14.5L21 17l-2.5 2.5"/></svg>`,
    repetir: `<svg viewBox="0 0 24 24"><path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H19M16.5 3.5L19 6l-2.5 2.5M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H5M7.5 20.5L5 18l2.5-2.5"/></svg>`,
    abajo: `<svg viewBox="0 0 24 24"><path d="M6 9.5l6 6 6-6"/></svg>`,
    compartir: `<svg viewBox="0 0 24 24"><circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4M8.2 13.2l7.6 4"/></svg>`,
    puntos: `<svg viewBox="0 0 24 24"><circle cx="12" cy="5.5" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="12" cy="18.5" r="1.8"/></svg>`,
    lupa: `<svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>`,
    x: `<svg viewBox="0 0 24 24"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`,
    check: `<svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`,
    carpeta: `<svg viewBox="0 0 24 24"><path d="M3.5 7.5a2 2 0 0 1 2-2h4l2 2.2h7a2 2 0 0 1 2 2v7.8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2z"/></svg>`,
    basura: `<svg viewBox="0 0 24 24"><path d="M4.5 7h15M9.5 7V4.8h5V7M6.5 7l.8 12.2c.1 1 .9 1.8 1.9 1.8h5.6c1 0 1.8-.8 1.9-1.8L17.5 7"/></svg>`,
    flecha: `<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
  };

  // ---------- listas ----------
  function biblioteca() {
    let l = (st.pista || []).slice();
    if (mem.orden === "az") l.sort((a, b) => a.titulo.localeCompare(b.titulo, "es", { sensitivity: "base" }));
    else l.sort((a, b) => b.fecha - a.fecha);
    return l;
  }
  function visibles() {
    const q = st.filtro.trim().toLowerCase();
    const l = biblioteca();
    return q ? l.filter((t) => (t.titulo + " " + t.artista + " " + t.album).toLowerCase().includes(q)) : l;
  }

  /** Los MP3 fuera de Pista, separados en: para revisar, ya copiados y descartados. */
  function candidatos() {
    const enPista = new Set((st.pista || []).map(firma));
    const out = { revisar: [], ya: [], desc: [] };
    for (const t of st.todos || []) {
      if (t.enPista) continue;
      const f = firma(t);
      if (mem.descartados[f]) out.desc.push(t);
      else if (enPista.has(f) || mem.importados[f]) out.ya.push(t);
      else out.revisar.push(t);
    }
    return out;
  }
  const pareceVoz = (t) => t.dur > 0 && t.dur < CORTA || VOZ.test(t.carpeta || "") || /^(ptt|aud|rec|voice|grabaci)/i.test(t.nombre || "");

  function marcarPorDefecto() {
    for (const t of candidatos().revisar) {
      if (st.tocadas.has(t.key)) continue;
      if (pareceVoz(t)) st.sel.delete(t.key); else st.sel.add(t.key);
    }
    const validas = new Set(candidatos().revisar.map((t) => t.key));
    for (const k of Array.from(st.sel)) if (!validas.has(k)) st.sel.delete(k);
  }

  function pedirListas(todo = true) {
    if (!st.permiso) return;
    N.buscar("pista");
    if (todo) { st.buscandoTodos = true; N.buscar("todo"); }
  }

  window.__onLista = (cual, txt) => {
    let l = [];
    try { l = JSON.parse(txt); } catch (e) {}
    if (cual === "pista") st.pista = l;
    else { st.todos = l; st.buscandoTodos = false; }
    if (st.todos && st.pista) marcarPorDefecto();
    globo();
    pintar();
  };

  function globo() {
    const n = st.todos && st.pista ? candidatos().revisar.length : 0;
    const g = $("#globo");
    g.hidden = !n;
    g.textContent = n > 99 ? "99+" : n;
  }

  // ---------- pantallas ----------
  function pintar() {
    const app = $("#app");
    app.classList.toggle("con-mini", !!st.son.activo);
    $$(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === st.tab));
    const s = $("#screen");
    const y = s.scrollTop;
    $(".accion-fija") && $(".accion-fija").remove();
    app.classList.remove("con-accion");
    if (!st.permiso) { s.innerHTML = pantallaPermiso(); $(".tabs").hidden = true; ligarPermiso(); return; }
    $(".tabs").hidden = false;
    s.innerHTML = st.tab === "sumar" ? pantallaSumar() : pantallaCanciones();
    if (st.tab === "sumar") ligarSumar(); else ligarCanciones();
    s.scrollTop = y;
    pintarMini();
  }

  function pantallaPermiso() {
    return `<div class="bienvenida">
      <div class="vinilo">${arte({ titulo: "Pista" })}</div>
      <h1>Tu música,<br>toda junta</h1>
      <p>Para encontrar los MP3 que descargas, Pista necesita permiso para ver la música del teléfono.</p>
      <button class="btn oro" id="permiso">Permitir ver mi música</button>
      <small>Pista solo lee tus canciones en el teléfono. No sube nada a internet y no borra nada sin que Android te lo pregunte.</small>
    </div>`;
  }
  function ligarPermiso() { $("#permiso").onclick = () => N.pedirPermiso(); }
  window.__onPermiso = (ok) => {
    st.permiso = !!ok;
    if (ok) { pedirListas(true); toast("Listo, ya puedo ver tu música"); }
    pintar();
  };

  function demo() { return enTelefono ? "" : `<p class="demo">Vista previa con canciones de ejemplo. En tu teléfono verás tus MP3 de verdad.</p>`; }

  function pantallaCanciones() {
    if (st.pista === null) return cargando("Buscando tu música…");
    const lib = biblioteca();
    const nuevos = st.todos ? candidatos().revisar.length : 0;
    let h = demo();
    if (st.apk) h += `<div class="aviso oro"><div class="pto">${IC.flecha}</div><div class="txt"><b>Hay una versión nueva de Pista</b>La ${esc(st.apk)} está lista para instalar.</div><button class="btn oro" id="instalar" style="height:40px;padding:0 14px">Instalar</button></div>`;
    if (!lib.length) {
      return h + `<div class="vacio"><div class="vinilo">${arte({ titulo: "vacío" })}</div>
        <h2>Todavía no hay canciones en Pista</h2>
        <p>${nuevos ? `Encontré ${plural(nuevos, "MP3", "MP3")} en tu teléfono. Elige las tuyas y las junto en tu carpeta.` : "Descarga tus canciones en MP3 y después búscalas desde aquí."}</p>
        <button class="btn oro" id="irSumar">${nuevos ? "Revisar mis MP3" : "Buscar mis MP3"}</button></div>`;
    }
    const ms = lib.reduce((a, t) => a + (t.dur || 0), 0);
    h += `<section class="hero"><div class="eti">Tu carpeta · Música › Pista</div>
      <h1>Mis canciones</h1>
      <div class="cifras">${plural(lib.length, "canción", "canciones")} · ${total(ms)}</div>
      <div class="acciones">
        <button class="btn oro" id="todo">${IC.play}Reproducir</button>
        <button class="btn linea" id="mezclar">${IC.mezcla}Aleatorio</button>
      </div></section>`;
    if (nuevos) h += `<div class="aviso"><div class="pto">${IC.lupa}</div><div class="txt"><b>${nuevos === 1 ? "Hay 1 MP3 nuevo" : `Hay ${nuevos} MP3 nuevos`}</b>Están fuera de tu carpeta. Revisa cuáles son tuyos.</div><button class="enlace" id="irSumar">Revisar</button></div>`;
    h += `<div class="herr"><label class="buscador">${IC.lupa}<input id="filtro" type="search" placeholder="Buscar en tus canciones" value="${esc(st.filtro)}" autocomplete="off"></label>
      <button class="orden" id="orden">${mem.orden === "az" ? "A–Z" : "Recientes"}</button></div>`;
    const vis = visibles();
    h += `<div class="lista" id="lista">${vis.map(filaTema).join("") || `<div class="nada">Ninguna canción coincide con “${esc(st.filtro)}”.</div>`}</div>`;
    return h;
  }

  function filaTema(t) {
    const on = st.son.activo && st.son.key === t.key;
    const ondas = on ? `<span class="ondas${st.son.sonando ? "" : " quieta"}"><i></i><i></i><i></i></span>` : "";
    return `<div class="fila${on ? " on" : ""}" data-key="${esc(t.key)}">
      ${arte(t)}
      <div class="info"><div class="t">${ondas}${esc(t.titulo)}</div><div class="s">${esc(t.artista || "Tu música")} · <span class="m">${dur(t.dur)}</span></div></div>
      <button class="mas" data-mas="${esc(t.key)}" aria-label="Opciones">${IC.puntos}</button></div>`;
  }

  function cargando(txt) {
    return `<div class="cargando"><div class="vinilo">${arte({ titulo: "carga" })}</div><div>${esc(txt)}</div></div>`;
  }

  function ligarCanciones() {
    const irS = $("#irSumar"); if (irS) irS.onclick = () => ir("sumar");
    const ins = $("#instalar"); if (ins) ins.onclick = () => N.installUpdate();
    const todo = $("#todo"); if (todo) todo.onclick = () => tocar(biblioteca(), 0, false);
    const mez = $("#mezclar"); if (mez) mez.onclick = () => tocar(biblioteca(), Math.floor(Math.random() * biblioteca().length), true);
    const f = $("#filtro");
    if (f) f.oninput = () => { st.filtro = f.value; $("#lista").innerHTML = visibles().map(filaTema).join("") || `<div class="nada">Ninguna canción coincide con “${esc(st.filtro)}”.</div>`; };
    const o = $("#orden"); if (o) o.onclick = () => { mem.orden = mem.orden === "az" ? "recientes" : "az"; guardar(); pintar(); };
    const l = $("#lista");
    if (l) l.onclick = (e) => {
      const m = e.target.closest("[data-mas]");
      if (m) { menuTema(m.dataset.mas); return; }
      const fila = e.target.closest(".fila");
      if (!fila) return;
      const lista = visibles();
      const i = lista.findIndex((t) => t.key === fila.dataset.key);
      if (st.son.activo && st.son.key === fila.dataset.key) { abrirSonando(); return; }
      if (i >= 0) tocar(lista, i);
    };
  }

  function pantallaSumar() {
    if (st.todos === null || st.pista === null) return cargando("Buscando los MP3 de tu teléfono…");
    const c = candidatos();
    let h = demo() + `<div class="intro"><h1>Sumar a Pista</h1>`;
    if (!c.revisar.length) {
      h += `<p>${st.todos.filter((t) => !t.enPista).length ? "No hay MP3 nuevos por revisar. Todo lo que encontré ya está en Pista o lo descartaste." : "No encontré MP3 fuera de tu carpeta. Cuando descargues canciones nuevas, aparecen aquí."}</p></div>
        <div class="pad"><button class="btn linea ancho" id="rebuscar">${IC.lupa}Buscar de nuevo</button></div>`;
    } else {
      h += `<p>Encontré ${plural(c.revisar.length, "MP3", "MP3")} fuera de tu carpeta. Deja marcadas tus canciones y quita lo que no es música, como notas de voz.</p></div>
      <div class="barra-sel"><div class="cuenta"><b>${st.sel.size}</b> de ${c.revisar.length} marcadas</div>
        <button class="enlace" id="todas">${st.sel.size === c.revisar.length ? "Ninguna" : "Marcar todas"}</button>
        <button class="enlace" id="rebuscar">Buscar de nuevo</button></div>
      <div class="lista" id="cands">${c.revisar.map(filaCand).join("")}</div>`;
    }
    if (c.ya.length) {
      h += `<div class="plegado"><div class="fila-p"><span>${c.ya.length === 1 ? "1 MP3 ya tiene su copia en Pista." : `${c.ya.length} MP3 ya tienen su copia en Pista.`}</span>
        <button class="enlace" id="verYa">${st.verYa ? "Ocultar" : "Ver"}</button></div>
        ${st.verYa ? `<div style="margin-top:8px">${c.ya.map((t) => `<div class="desc"><div class="info"><div class="t">${esc(t.titulo)}</div><div class="s">${esc(carpetaCorta(t.carpeta))} · ${dur(t.dur)}</div></div></div>`).join("")}
        <button class="btn linea ancho" id="borrarYa" style="margin-top:10px">${IC.basura}Borrar estos originales</button></div>` : ""}</div>`;
    }
    if (c.desc.length) h += `<div class="plegado"><div class="fila-p"><span>${plural(c.desc.length, "descartado", "descartados")}. No vuelven a aparecer aquí.</span><button class="enlace" id="verDesc">Ver</button></div></div>`;
    return h;
  }

  function filaCand(t) {
    const sel = st.sel.has(t.key);
    const voz = pareceVoz(t);
    const prev = st.son.activo && st.son.key === t.key && st.son.sonando;
    return `<div class="cand${sel ? " sel" : " no"}" data-key="${esc(t.key)}">
      <span class="caja">${IC.check}</span>
      <button class="prev${prev ? " on" : ""}" data-prev="${esc(t.key)}" aria-label="Escuchar">${arte(t)}<span class="play">${prev ? IC.pausa : IC.play}</span></button>
      <div class="info"><div class="t">${esc(t.titulo)}</div>
        <div class="s">${voz ? `<span class="marca-voz">${t.dur < CORTA ? "Corto" : "¿Nota de voz?"}</span>` : ""}${esc(carpetaCorta(t.carpeta))} · <span class="m">${dur(t.dur)}</span> · ${peso(t.size)}</div></div>
      <button class="quita" data-quita="${esc(t.key)}" aria-label="Descartar">${IC.x}</button></div>`;
  }

  function accionFija() {
    const n = st.sel.size;
    const d = document.createElement("div");
    d.className = "accion-fija" + (n ? "" : " fuera");
    d.innerHTML = `<button class="btn oro ancho" id="pasar">${IC.carpeta.replace("<svg", '<svg style="fill:none;stroke:#1A1306;stroke-width:1.9"')}Pasar ${plural(n, "canción", "canciones")} a Pista</button>`;
    $("#app").appendChild(d);
    $("#app").classList.toggle("con-accion", !!n);
    $("#pasar").onclick = confirmarPasar;
  }

  function ligarSumar() {
    const rb = $("#rebuscar"); if (rb) rb.onclick = () => { st.todos = null; pintar(); pedirListas(true); };
    const todas = $("#todas");
    if (todas) todas.onclick = () => {
      const c = candidatos().revisar;
      const marcar = st.sel.size !== c.length;
      c.forEach((t) => { st.tocadas.add(t.key); marcar ? st.sel.add(t.key) : st.sel.delete(t.key); });
      pintar();
    };
    const vy = $("#verYa"); if (vy) vy.onclick = () => { st.verYa = !st.verYa; pintar(); };
    const by = $("#borrarYa"); if (by) by.onclick = borrarOriginalesYa;
    const vd = $("#verDesc"); if (vd) vd.onclick = verDescartados;
    const l = $("#cands");
    if (l) {
      accionFija();
      l.onclick = (e) => {
        const q = e.target.closest("[data-quita]");
        if (q) { descartar(q.dataset.quita); return; }
        const p = e.target.closest("[data-prev]");
        if (p) { escuchar(p.dataset.prev); return; }
        const f = e.target.closest(".cand");
        if (!f) return;
        const k = f.dataset.key;
        st.tocadas.add(k);
        st.sel.has(k) ? st.sel.delete(k) : st.sel.add(k);
        vibrar(8);
        f.classList.toggle("sel", st.sel.has(k));
        f.classList.toggle("no", !st.sel.has(k));
        actualizarCuenta();
      };
    }
  }

  function actualizarCuenta() {
    const c = candidatos().revisar.length;
    const b = $(".barra-sel .cuenta"); if (b) b.innerHTML = `<b>${st.sel.size}</b> de ${c} marcadas`;
    const t = $("#todas"); if (t) t.textContent = st.sel.size === c ? "Ninguna" : "Marcar todas";
    const a = $(".accion-fija");
    if (a) {
      a.classList.toggle("fuera", !st.sel.size);
      $("#app").classList.toggle("con-accion", !!st.sel.size);
      $("#pasar").lastChild.textContent = `Pasar ${plural(st.sel.size, "canción", "canciones")} a Pista`;
    }
  }

  function descartar(key) {
    const t = (st.todos || []).find((x) => x.key === key);
    if (!t) return;
    const f = firma(t);
    mem.descartados[f] = { titulo: t.titulo, nombre: t.nombre, carpeta: t.carpeta, size: t.size, dur: t.dur };
    st.sel.delete(key);
    guardar();
    vibrar(14);
    globo();
    pintar();
    toast(`Quitaste “${t.titulo}” de la lista`, "Deshacer", () => { delete mem.descartados[f]; st.tocadas.delete(key); guardar(); marcarPorDefecto(); globo(); pintar(); });
  }

  function escuchar(key) {
    if (st.son.activo && st.son.key === key) { N.alternar(); return; }
    const t = (st.todos || []).find((x) => x.key === key);
    if (t) tocar([t], 0, false, true);
  }

  // ---------- pasar a la carpeta ----------
  function confirmarPasar() {
    const temas = candidatos().revisar.filter((t) => st.sel.has(t.key));
    if (!temas.length) return;
    const n = temas.length;
    const pesoTotal = temas.reduce((a, t) => a + (t.size || 0), 0);
    hoja(`<div class="asa"></div>
      <h3>Pasar ${plural(n, "canción", "canciones")} a tu carpeta</h3>
      <p class="sub">${peso(pesoTotal)} en total. Así quedan todas juntas y Pista las encuentra siempre.</p>
      <div class="destino">${IC.carpeta}<div><b>Música › Pista</b><span>Music/Pista en la memoria del teléfono</span></div></div>
      <button class="opcion${st.mover ? " on" : ""}" data-modo="mover"><span class="punto"></span><div><b>Mover</b><span>Se copian a Pista y después Android te pregunta si borra los originales. Así no quedan repetidas.</span></div></button>
      <button class="opcion${st.mover ? "" : " on"}" data-modo="copiar"><span class="punto"></span><div><b>Copiar</b><span>Se copian a Pista y los originales se quedan donde están.</span></div></button>
      <div class="botonera"><button class="btn oro ancho" id="ok">${st.mover ? "Mover" : "Copiar"} ${plural(n, "canción", "canciones")}</button>
      <button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
    $$(".opcion").forEach((b) => b.onclick = () => {
      st.mover = b.dataset.modo === "mover";
      $$(".opcion").forEach((x) => x.classList.toggle("on", x === b));
      $("#ok").textContent = `${st.mover ? "Mover" : "Copiar"} ${plural(n, "canción", "canciones")}`;
    });
    $("#cancelar").onclick = cerrarHoja;
    $("#ok").onclick = () => {
      cerrarHoja();
      st.pasando = true;
      capa(0, n);
      N.pasar(JSON.stringify({ mover: st.mover, temas: temas.map((t) => ({ key: t.key, uri: t.uri, nombre: t.nombre, size: t.size })) }));
    };
  }

  function capa(hecho, total) {
    const c = $("#capa");
    c.hidden = false;
    $("#toast").classList.remove("on");
    if (!c.firstChild) c.innerHTML = `<div class="caja-p"><div class="vinilo">${arte({ titulo: "Pista" })}</div><h3>Pasando tus canciones</h3><p id="capaTxt"></p><div class="bar"><i id="capaBar"></i></div></div>`;
    $("#capaTxt").textContent = hecho >= total ? "Terminando…" : `Van ${hecho} de ${total}`;
    $("#capaBar").style.width = (total ? (hecho / total) * 100 : 0) + "%";
  }
  window.__onProgreso = (h, t) => capa(h, t);

  window.__onPasado = (txt) => {
    let r = {};
    try { r = JSON.parse(txt); } catch (e) {}
    st.pasando = false;
    $("#capa").hidden = true;
    $("#capa").innerHTML = "";
    const keys = new Set(r.keys || []);
    for (const t of st.todos || []) if (keys.has(t.key)) { mem.importados[firma(t)] = Date.now(); st.sel.delete(t.key); }
    guardar();
    const n = (r.copiadas || 0) + (r.yaEstaban || 0);
    let msg = n ? `Listo: ${plural(n, "canción", "canciones")} en Pista` : "No pude pasar ninguna canción";
    if (r.fallas) msg += `. ${plural(r.fallas, "no se pudo copiar", "no se pudieron copiar")}`;
    toast(msg);
    if (n && !r.mover) { st.tab = "canciones"; }
    pedirListas(true);
  };

  window.__onBorrado = (motivo, ok) => {
    if (motivo === "mover") {
      toast(ok ? "Listo. Tus canciones quedaron solo en Pista" : "Se copiaron a Pista. Los originales se quedaron donde estaban");
      st.tab = "canciones";
    } else if (motivo === "quitar") {
      if (ok) toast("Quitada de Pista");
    } else if (motivo === "ya") {
      if (ok) toast("Borré los originales repetidos");
    }
    pedirListas(true);
    pintar();
  };

  function borrarOriginalesYa() {
    const ya = candidatos().ya;
    if (!ya.length) return;
    hoja(`<div class="asa"></div><h3>¿Borrar ${ya.length === 1 ? "el original" : `los ${ya.length} originales`}?</h3>
      <p class="sub">Ya tienes ${ya.length === 1 ? "su copia" : "sus copias"} en Pista, así que solo se borra lo repetido. Android te va a pedir que lo confirmes.</p>
      <div class="botonera"><button class="btn rojo ancho" id="ok">Borrar originales</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
    $("#cancelar").onclick = cerrarHoja;
    $("#ok").onclick = () => { cerrarHoja(); N.quitar(JSON.stringify(ya.map((t) => t.uri)), "ya"); };
  }

  function verDescartados() {
    const l = Object.entries(mem.descartados);
    hoja(`<div class="asa"></div><h3>Descartados</h3><p class="sub">No los borré del teléfono, solo los saqué de la lista. Recupera el que quieras.</p>
      <div id="descs">${l.map(([f, d]) => `<div class="desc"><div class="info"><div class="t">${esc(d.titulo || d.nombre)}</div><div class="s">${esc(carpetaCorta(d.carpeta))} · ${dur(d.dur)}</div></div><button class="enlace" data-rec="${esc(f)}">Recuperar</button></div>`).join("") || `<p class="sub">No hay nada descartado.</p>`}</div>
      <div class="botonera"><button class="btn linea ancho" id="cerrar">Cerrar</button></div>`);
    $("#cerrar").onclick = cerrarHoja;
    $("#descs").onclick = (e) => {
      const b = e.target.closest("[data-rec]");
      if (!b) return;
      delete mem.descartados[b.dataset.rec];
      guardar();
      b.closest(".desc").remove();
      marcarPorDefecto();
      globo();
      pintar();
    };
  }

  // ---------- menú de una canción ----------
  function menuTema(key) {
    const t = (st.pista || []).find((x) => x.key === key);
    if (!t) return;
    hoja(`<div class="asa"></div>
      <div class="cab-tema">${arte(t)}<div><b>${esc(t.titulo)}</b><span>${esc(t.artista || "Tu música")} · ${dur(t.dur)} · ${peso(t.size)}</span></div></div>
      <button class="menu-item" id="mPlay">${IC.play.replace("<svg", '<svg style="fill:var(--suave);stroke:none"')}Reproducir</button>
      <button class="menu-item" id="mComp">${IC.compartir}Compartir</button>
      <button class="menu-item peligro" id="mQuitar">${IC.basura}Quitar de Pista</button>`);
    $("#mPlay").onclick = () => { cerrarHoja(); const l = visibles(); tocar(l, Math.max(0, l.findIndex((x) => x.key === key))); };
    $("#mComp").onclick = () => { cerrarHoja(); N.compartir(t.uri, t.titulo); };
    $("#mQuitar").onclick = () => {
      hoja(`<div class="asa"></div><h3>¿Quitar “${esc(t.titulo)}”?</h3>
        <p class="sub">Se borra el archivo de la carpeta Música › Pista. Android te va a pedir que lo confirmes.</p>
        <div class="botonera"><button class="btn rojo ancho" id="ok">Quitar de Pista</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
      $("#cancelar").onclick = cerrarHoja;
      $("#ok").onclick = () => {
        cerrarHoja();
        if (st.son.activo && st.son.key === t.key) N.siguiente();
        N.quitar(JSON.stringify([t.uri]), "quitar");
      };
    };
  }

  // ---------- hojas ----------
  function hoja(html) {
    $("#toast").classList.remove("on");
    $("#sheet").innerHTML = html;
    $("#sheet").classList.add("on");
    $("#scrim").classList.add("on");
  }
  function cerrarHoja() {
    $("#sheet").classList.remove("on");
    $("#scrim").classList.remove("on");
  }
  $("#scrim").onclick = cerrarHoja;

  function ajustes() {
    const v = (() => { try { return N.version(); } catch (e) { return ""; } })();
    const nd = Object.keys(mem.descartados).length;
    hoja(`<div class="asa"></div><h3>Ajustes</h3>
      <div class="ajuste"><div class="e">Tu carpeta</div><p class="ruta">Música › Pista</p><p>En la app Archivos la encuentras como Music/Pista. Si copias ahí un MP3 a mano, también aparece en Mis canciones.</p></div>
      <div class="ajuste"><div class="e">Descartados</div><p>${nd ? plural(nd, "archivo que quitaste de la lista.", "archivos que quitaste de la lista.") : "No descartaste nada todavía."}</p>${nd ? `<button class="enlace" id="verD">Ver y recuperar</button>` : ""}</div>
      <div class="ajuste"><div class="e">Versión</div><p>Pista ${esc(v)}</p><button class="enlace" id="act">Buscar actualizaciones</button></div>`);
    const vd = $("#verD"); if (vd) vd.onclick = verDescartados;
    $("#act").onclick = () => { st.buscandoAct = true; N.checkUpdate(); toast("Revisando…"); };
  }
  $("#btnAjustes").onclick = ajustes;

  window.__onUpdate = (txt) => {
    let r = {};
    try { r = JSON.parse(txt); } catch (e) {}
    const manual = st.buscandoAct; st.buscandoAct = false;
    if (r.estado === "apk") { st.apk = r.version || "nueva"; pintar(); if (manual) { cerrarHoja(); toast("Hay una versión nueva lista para instalar"); } }
    else if (manual) toast(r.estado === "error" ? "No pude revisar ahora. Prueba más tarde." : r.estado === "pantallas" ? "Pista se actualizó" : "Pista está al día");
  };

  // ---------- reproductor ----------
  function paraCola(t) { return { key: t.key, uri: t.uri, titulo: t.titulo, artista: t.artista, vol: t.vol, id: t.id, dur: t.dur }; }

  function tocar(lista, i, mezclar = false, prueba = false) {
    if (!lista.length) return;
    st.prueba = prueba;
    N.tocar(JSON.stringify(lista.map(paraCola)), i, 0, !!mezclar);
    vibrar(10);
    leerEstado();
  }

  function leerEstado() {
    let e = {};
    try { e = JSON.parse(N.estado()); } catch (x) {}
    const antes = st.son;
    st.son = e;
    const cambio = antes.key !== e.key || antes.sonando !== e.sonando || antes.activo !== e.activo;
    if (cambio) {
      if (st.tab === "canciones") $$(".fila").forEach((f) => {
        const on = e.activo && f.dataset.key === e.key;
        if (on !== f.classList.contains("on") || on) {
          const t = (st.pista || []).find((x) => x.key === f.dataset.key);
          if (t) f.outerHTML = filaTema(t);
        }
      });
      if (st.tab === "sumar") $$(".cand").forEach((f) => {
        const t = (st.todos || []).find((x) => x.key === f.dataset.key);
        if (t) f.outerHTML = filaCand(t);
      });
      $("#app").classList.toggle("con-mini", !!e.activo);
      pintarMini();
      if (st.abierto) pintarSonando();
    } else tic();
  }
  window.__onSonando = leerEstado;

  function temaDe(e) {
    return (st.pista || []).find((x) => x.key === e.key) || (st.todos || []).find((x) => x.key === e.key) || { titulo: e.titulo, artista: e.artista, vol: e.vol, id: e.id };
  }

  function pintarMini() {
    const m = $("#mini");
    const e = st.son;
    if (!e.activo || !st.permiso) { m.hidden = true; return; }
    m.hidden = false;
    const t = temaDe(e);
    m.innerHTML = `${arte(t)}<div class="info"><div class="t">${esc(e.titulo)}</div><div class="s">${esc(e.artista || "Tu música")}</div></div>
      <button class="b p" id="mAlt" aria-label="${e.sonando ? "Pausa" : "Reproducir"}">${e.sonando ? IC.pausa : IC.play}</button>
      <button class="b" id="mSig" aria-label="Siguiente">${IC.sig}</button><i class="linea-t" id="mLinea"></i>`;
    $("#mAlt").onclick = (x) => { x.stopPropagation(); N.alternar(); vibrar(8); };
    $("#mSig").onclick = (x) => { x.stopPropagation(); N.siguiente(); vibrar(8); };
    m.onclick = abrirSonando;
    tic();
  }

  function abrirSonando() {
    if (!st.son.activo) return;
    st.abierto = true;
    const s = $("#sonando");
    s.hidden = false;
    pintarSonando();
    requestAnimationFrame(() => requestAnimationFrame(() => s.classList.add("on")));
  }
  function cerrarSonando() {
    st.abierto = false;
    const s = $("#sonando");
    s.classList.remove("on");
    setTimeout(() => { if (!st.abierto) s.hidden = true; }, 330);
  }

  let arrastrando = false;
  function pintarSonando() {
    const e = st.son;
    const s = $("#sonando");
    if (!e.activo) { cerrarSonando(); return; }
    const t = temaDe(e);
    const src = enTelefono && t.vol ? `/portada/${encodeURIComponent(t.vol)}/${t.id}.jpg` : "";
    s.classList.toggle("pausa", !e.sonando);
    s.innerHTML = `<div class="fondo" id="fondo"></div><div class="fondo-c"></div>
      <div class="cab"><button class="icono" id="bajar" aria-label="Cerrar">${IC.abajo}</button>
        <div class="centro">Sonando<span>${st.prueba ? "Escuchando antes de sumar" : `${e.lugar} de ${e.total}`}</span></div>
        <button class="icono" id="comp" aria-label="Compartir">${IC.compartir}</button></div>
      <div class="portada">${arte(t)}</div>
      <h2>${esc(e.titulo)}</h2><div class="art">${esc(e.artista || "Tu música")}</div>
      <div class="avance"><input type="range" id="barra" min="0" max="${Math.max(1, e.dur)}" value="${e.pos || 0}" step="250" aria-label="Avance"></div>
      <div class="tiempos"><span id="tPos">${dur(e.pos)}</span><span id="tDur">${dur(e.dur)}</span></div>
      <div class="mandos">
        <button class="chico${e.aleatorio ? " on" : ""}" id="bMez" aria-label="Aleatorio">${IC.mezcla}</button>
        <button id="bAnt" aria-label="Anterior">${IC.ant}</button>
        <button class="grande" id="bAlt" aria-label="${e.sonando ? "Pausa" : "Reproducir"}">${e.cargando && e.sonando ? `<span class="girando"></span>` : e.sonando ? IC.pausa : IC.play}</button>
        <button id="bSig" aria-label="Siguiente">${IC.sig}</button>
        <button class="chico${e.repetir ? " on" : ""}" id="bRep" aria-label="Repetir">${IC.repetir}${e.repetir === 2 ? `<span class="uno">1</span>` : ""}</button>
      </div>`;
    if (src) {
      const img = new Image();
      img.onload = () => { const f = $("#fondo"); if (f) f.style.backgroundImage = `url("${src}")`; };
      img.src = src;
    } else {
      const [a, b] = tono(t.titulo || "x");
      $("#fondo").style.background = `radial-gradient(60% 50% at 50% 35%, hsl(${a} 60% 35%), transparent), hsl(${b} 50% 10%)`;
    }
    $("#bajar").onclick = cerrarSonando;
    $("#comp").onclick = () => { if (e.uri) N.compartir(e.uri, e.titulo); };
    $("#bAlt").onclick = () => { N.alternar(); vibrar(10); };
    $("#bSig").onclick = () => { N.siguiente(); vibrar(8); };
    $("#bAnt").onclick = () => { N.anterior(); vibrar(8); };
    $("#bMez").onclick = () => { N.aleatorio(!e.aleatorio); vibrar(8); toast(!e.aleatorio ? "Aleatorio activado" : "En orden"); };
    $("#bRep").onclick = () => { const r = ((e.repetir || 0) + 1) % 3; N.repetir(r); vibrar(8); toast(["Sin repetir", "Repetir todas", "Repetir esta canción"][r]); };
    const b = $("#barra");
    const pintarBarra = () => b.style.setProperty("--p", (b.value / b.max) * 100 + "%");
    pintarBarra();
    b.oninput = () => { arrastrando = true; $("#tPos").textContent = dur(+b.value); pintarBarra(); };
    b.onchange = () => { N.saltar(+b.value); arrastrando = false; setTimeout(leerEstado, 120); };
  }

  /** Cada medio segundo se mueve la barra, sin repintar todo. */
  function tic() {
    const e = st.son;
    if (!e.activo) return;
    const ml = $("#mLinea"); if (ml) ml.style.width = (e.dur ? Math.min(100, (e.pos / e.dur) * 100) : 0) + "%";
    if (st.abierto && !arrastrando) {
      const b = $("#barra");
      if (b) { b.max = Math.max(1, e.dur); b.value = e.pos || 0; b.style.setProperty("--p", (e.dur ? (e.pos / e.dur) * 100 : 0) + "%"); }
      const tp = $("#tPos"); if (tp) tp.textContent = dur(e.pos);
      const td = $("#tDur"); if (td) td.textContent = dur(e.dur);
    }
  }
  setInterval(() => { if (st.son.activo && st.son.sonando && !document.hidden) leerEstado(); }, 500);

  // ---------- navegación ----------
  function ir(tab) {
    if (tab === "sumar" && st.todos === null && !st.buscandoTodos) pedirListas(true);
    st.tab = tab;
    $("#screen").scrollTop = 0;
    pintar();
  }
  $$(".tab").forEach((b) => b.onclick = () => ir(b.dataset.tab));

  window.__back = () => {
    if ($("#sheet").classList.contains("on")) { cerrarHoja(); return true; }
    if (st.abierto) { cerrarSonando(); return true; }
    if (st.tab !== "canciones") { ir("canciones"); return true; }
    return false;
  };

  window.__onResume = () => {
    const antes = st.permiso;
    st.permiso = N.tienePermiso();
    if (st.permiso && !st.pasando) pedirListas(true);
    else if (antes !== st.permiso) pintar();
    leerEstado();
    let a = ""; try { a = N.irPantalla(); } catch (e) {}
    if (a === "sonando") abrirSonando();
    try { const p = N.pendingApk(); if (p && p !== st.apk) { st.apk = p; pintar(); } } catch (e) {}
  };

  // ---------- arranque ----------
  pintar();
  pedirListas(true);
  leerEstado();
  try { N.webReady(); } catch (e) {}
  try { if (N.irPantalla() === "sonando") setTimeout(abrirSonando, 300); } catch (e) {}

  // ---------------- Simulación para ver las pantallas en el navegador ----------------
  function simulacion() {
    const m = (min, s) => (min * 60 + s) * 1000;
    const ahora = Date.now(), dia = 86400000;
    let id = 100;
    const t = (titulo, carpeta, d, dias, nombre, artista = "Jota") => ({
      key: "external_primary:" + (++id), vol: "external_primary", id, uri: "content://media/external_primary/audio/media/" + id,
      nombre: nombre || titulo + ".mp3", titulo, artista, album: "", dur: d, size: Math.round(d / 1000 * 40000), carpeta, fecha: ahora - dias * dia, enPista: carpeta === "Music/Pista/",
    });
    let todos = [
      t("Dos banderas", "Music/Pista/", m(3, 42), 9),
      t("Bendición", "Music/Pista/", m(3, 18), 7),
      t("La silla vacía", "Music/Pista/", m(4, 5), 6),
      t("Media alegría", "Music/Pista/", m(2, 56), 4),
      t("Fuego lento", "Download/", m(3, 31), 1, "Fuego lento.mp3"),
      t("Todo bien", "Download/", m(3, 2), 1, "Todo bien (v2).mp3"),
      t("Escribiendo", "Download/", m(3, 47), 0, "Escribiendo.mp3"),
      t("Nota de voz 014", "Recordings/", m(0, 42), 2, "Nota de voz 014.mp3", ""),
      t("Grabación 2026-12-29", "Recordings/Voice Recorder/", m(1, 38), 3, "Grabacion_20261229.mp3", ""),
    ];
    let son = null, timer = null;
    const call = (fn, ...a) => setTimeout(() => window[fn] && window[fn](...a), 350);
    const avisar = () => setTimeout(() => window.__onSonando && window.__onSonando(), 30);
    const S = {
      load: () => "", save: () => {},
      tienePermiso: () => true, pedirPermiso: () => call("__onPermiso", true),
      buscar: (c) => call("__onLista", c, JSON.stringify(c === "todo" ? todos : todos.filter((x) => x.enPista))),
      pasar: (json) => {
        const p = JSON.parse(json);
        let i = 0;
        const paso = () => {
          window.__onProgreso(i, p.temas.length);
          if (i < p.temas.length) { i++; setTimeout(paso, 380); return; }
          const copias = p.temas.map((x) => { const o = todos.find((y) => y.key === x.key); return Object.assign({}, o, { key: "external_primary:" + (++id), id, carpeta: "Music/Pista/", enPista: true, fecha: Date.now() }); });
          todos = todos.concat(copias);
          if (p.mover) todos = todos.filter((y) => !p.temas.some((x) => x.key === y.key));
          window.__onPasado(JSON.stringify({ copiadas: p.temas.length, yaEstaban: 0, fallas: 0, mover: p.mover, keys: p.temas.map((x) => x.key), originales: [] }));
          if (p.mover) setTimeout(() => window.__onBorrado("mover", true), 500);
        };
        setTimeout(paso, 200);
      },
      quitar: (json, motivo) => {
        const uris = JSON.parse(json);
        todos = todos.filter((x) => !uris.includes(x.uri));
        call("__onBorrado", motivo, true);
      },
      compartir: (u, titulo) => window.__toast && window.__toast("En el teléfono se abre el menú para compartir “" + titulo + "”"),
      tocar: (json, i, pos, mez) => {
        const cola = JSON.parse(json);
        son = { cola, orden: cola.map((_, k) => k), paso: i, pos: 0, sonando: true, aleatorio: !!mez, repetir: 0 };
        correr(); avisar();
      },
      alternar: () => { if (son) { son.sonando = !son.sonando; correr(); avisar(); } },
      siguiente: () => { if (son) { son.paso = (son.paso + 1) % son.orden.length; son.pos = 0; son.sonando = true; correr(); avisar(); } },
      anterior: () => { if (son) { if (son.pos > 3500) son.pos = 0; else son.paso = (son.paso - 1 + son.orden.length) % son.orden.length; son.pos = 0; avisar(); } },
      saltar: (ms) => { if (son) son.pos = ms; },
      aleatorio: (on) => { if (son) { son.aleatorio = on; avisar(); } },
      repetir: (r) => { if (son) { son.repetir = r; avisar(); } },
      irA: () => {}, detener: () => { son = null; avisar(); },
      estado: () => {
        if (!son) return JSON.stringify({ activo: false });
        const c = son.cola[son.orden[son.paso]];
        return JSON.stringify({ activo: true, key: c.key, titulo: c.titulo, artista: c.artista, vol: c.vol, id: c.id, uri: c.uri, pos: son.pos, dur: c.dur, sonando: son.sonando, cargando: false, aleatorio: son.aleatorio, repetir: son.repetir, lugar: son.paso + 1, total: son.orden.length });
      },
      webReady: () => {}, irPantalla: () => "", checkUpdate: () => call("__onUpdate", JSON.stringify({ estado: "al_dia" })), installUpdate: () => {}, pendingApk: () => "", version: () => "vista previa", vibrate: () => {},
    };
    function correr() {
      clearInterval(timer);
      if (!son || !son.sonando) return;
      timer = setInterval(() => {
        son.pos += 500;
        const c = son.cola[son.orden[son.paso]];
        if (son.pos >= c.dur) S.siguiente();
      }, 500);
    }
    return S;
  }
})();
