/* Project Sound: tu música, toda junta. */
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
    gusta: guardado.gusta || {},             // firma -> fecha
    listas: guardado.listas || [],           // [{id, nombre, temas: [firma], fecha}]
    plays: guardado.plays || {},             // firma -> veces
    recientes: guardado.recientes || [],     // [firma], la más nueva primero
    ultima: guardado.ultima || null,         // {cola: [firma], firma, pos, mez}
    vista: guardado.vista || "canciones",
    letras: guardado.letras || {},           // firma -> letra pegada
    edit: guardado.edit || {},               // firma -> {titulo, artista, pv}
    tiempos: guardado.tiempos || {},         // firma -> {n, t: [ms por línea]} marcados al sincronizar
    artista: guardado.artista != null ? guardado.artista : "Jota", // nombre de artista para todas tus canciones
  };
  let guardarT = 0;
  function guardar() {
    const s = JSON.stringify(mem);
    try { localStorage.setItem(KEY, s); } catch (e) {}
    try { N.save(s); } catch (e) {}
  }
  function guardarLuego() { clearTimeout(guardarT); guardarT = setTimeout(guardar, 4000); }
  const firma = (t) => (t.nombre || "").toLowerCase() + "|" + (t.size || 0);

  // ---------- estado ----------
  const st = {
    tab: "inicio",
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
    lista: null,    // id de la lista abierta en Biblioteca
    ctx: {},        // listas que se están mostrando, para saber qué tocar
    contada: "",    // última canción sumada a las escuchas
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
  const simPortadas = {}; // solo para la vista previa en el navegador
  const urlPortada = (t) => t.sinPropia ? "" : !enTelefono ? (simPortadas[t.key] || "") : t.vol && t.id != null ? `/portada/${encodeURIComponent(t.vol)}/${t.id}.jpg${t.pv ? "?v=" + t.pv : ""}` : "";
  function arte(t, cls = "") {
    const [a, b] = tono(t.tituloArchivo || t.titulo || t.nombre || "x");
    const src = urlPortada(t);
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
    cora: `<svg viewBox="0 0 24 24"><path d="M12 20.3s-7.8-4.6-7.8-10.4A4.4 4.4 0 0 1 12 7.2a4.4 4.4 0 0 1 7.8 2.7c0 5.8-7.8 10.4-7.8 10.4z"/></svg>`,
    luna: `<svg viewBox="0 0 24 24"><path d="M19.5 14.6A7.8 7.8 0 0 1 9.4 4.5a7.8 7.8 0 1 0 10.1 10.1z"/></svg>`,
    cola: `<svg viewBox="0 0 24 24"><path d="M4 6h12M4 11h12M4 16h7M15.5 14.5v6l5-3z"/></svg>`,
    mas: `<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>`,
    atras: `<svg viewBox="0 0 24 24"><path d="M15 5.5L8.5 12l6.5 6.5"/></svg>`,
    despues: `<svg viewBox="0 0 24 24"><path d="M4 12h9M4 17h9M4 7h6"/><path d="M15 4.5v6l5-3z"/></svg>`,
    aLista: `<svg viewBox="0 0 24 24"><path d="M4 6h11M4 11h11M4 16h7"/><path d="M17.5 13v7M14 16.5h7"/></svg>`,
    lapiz: `<svg viewBox="0 0 24 24"><path d="M4.5 19.5l1-4L15.8 5.2a2 2 0 0 1 2.9 0l.1.1a2 2 0 0 1 0 2.9L8.5 18.5z"/></svg>`,
    letra: `<svg viewBox="0 0 24 24"><path d="M5 6h14M5 10.5h14M5 15h8"/><circle cx="17" cy="17.5" r="2.2"/><path d="M19.2 17.5V11"/></svg>`,
    comillas: `<svg viewBox="0 0 24 24" class="lleno"><path d="M4 17.5c0-4.6 1.6-8 5.2-10.3l1 1.5C8.4 10.1 7.6 11.6 7.5 13.5H10V19H4zM13 17.5c0-4.6 1.6-8 5.2-10.3l1 1.5c-1.8 1.4-2.6 2.9-2.7 4.8H19V19h-6z"/></svg>`,
    nota: `<svg viewBox="0 0 24 24"><path d="M9 18V6l11-2v12"/><circle cx="6.5" cy="18" r="2.6"/><circle cx="17.5" cy="16" r="2.6"/></svg>`,
    listas: `<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>`,
    reloj: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><path d="M12 7.5V12l3 2"/></svg>`,
    flecha: `<svg viewBox="0 0 24 24"><path d="M5 12h14M13 6l6 6-6 6"/></svg>`,
  };

  // ---------- listas ----------
  /** Los MP3 fuera de Project Sound, separados en: para revisar, ya copiados y descartados. */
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
    aplicarCambios(l);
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

  // ---------- colecciones ----------
  function porFirma() {
    const m = new Map();
    for (const t of st.pista || []) if (!m.has(firma(t))) m.set(firma(t), t);
    return m;
  }
  const deFirmas = (fs) => { const m = porFirma(); return fs.map((f) => m.get(f)).filter(Boolean); };
  const gustadas = () => {
    const l = (st.pista || []).filter((t) => mem.gusta[firma(t)]);
    return l.sort((a, b) => mem.gusta[firma(b)] - mem.gusta[firma(a)]);
  };
  const masEscuchadas = () => (st.pista || []).filter((t) => mem.plays[firma(t)]).sort((a, b) => mem.plays[firma(b)] - mem.plays[firma(a)]).slice(0, 5);
  const recientes = () => deFirmas(mem.recientes).slice(0, 12);
  const recienSumadas = () => (st.pista || []).slice().sort((a, b) => b.fecha - a.fecha);
  const lista = (id) => mem.listas.find((l) => l.id === id);
  const temasLista = (l) => l ? deFirmas(l.temas) : [];
  const meGusta = (t) => !!(t && mem.gusta[firma(t)]);

  function alternarGusta(t) {
    if (!t) return;
    const f = firma(t);
    if (mem.gusta[f]) { delete mem.gusta[f]; toast("Quitada de Me gusta"); }
    else { mem.gusta[f] = Date.now(); toast("Agregada a Me gusta"); vibrar(18); }
    guardar();
  }

  function mosaico(temas, cls = "") {
    const t4 = temas.slice(0, 4);
    if (t4.length < 4) return `<div class="mosaico uno ${cls}">${arte(t4[0] || { titulo: "lista vacía" })}</div>`;
    return `<div class="mosaico ${cls}">${t4.map((t) => arte(t)).join("")}</div>`;
  }

  // ---------- pantallas ----------
  function pintar() {
    const app = $("#app");
    app.classList.toggle("con-mini", miniVisible());
    $$(".tab").forEach((b) => b.classList.toggle("on", b.dataset.tab === st.tab));
    const s = $("#screen");
    const y = s.scrollTop;
    $(".accion-fija") && $(".accion-fija").remove();
    app.classList.remove("con-accion");
    st.ctx = {};
    if (!st.permiso) { s.innerHTML = pantallaPermiso(); $(".tabs").hidden = true; $("#mini").hidden = true; ligarPermiso(); return; }
    $(".tabs").hidden = false;
    s.onclick = null;
    if (st.tab === "sumar") { s.innerHTML = pantallaSumar(); ligarSumar(); }
    else { s.innerHTML = st.tab === "biblioteca" ? pantallaBiblioteca() : st.tab === "buscar" ? pantallaBuscar() : pantallaInicio(); ligarComun(); }
    s.scrollTop = y;
    pintarMini();
  }

  function pantallaPermiso() {
    return `<div class="bienvenida">
      <img class="logo-g" src="img/logo.webp" alt="Project Sound">
      <div class="lema">Tu música · tu historia</div>
      <h1>Tu música,<br>toda junta</h1>
      <p>Para encontrar los MP3 que descargas, Project Sound necesita permiso para ver la música del teléfono.</p>
      <button class="btn oro" id="permiso">Permitir ver mi música</button>
      <small>Project Sound solo lee tus canciones en el teléfono. No sube nada a internet y no borra nada sin que Android te lo pregunte.</small>
    </div>`;
  }
  function ligarPermiso() { $("#permiso").onclick = () => N.pedirPermiso(); }
  window.__onPermiso = (ok) => {
    st.permiso = !!ok;
    if (ok) { pedirListas(true); toast("Listo, ya puedo ver tu música"); }
    pintar();
  };

  function demo() { return enTelefono ? "" : `<p class="demo">Vista previa con canciones de ejemplo. En tu teléfono verás tus MP3 de verdad.</p>`; }
  function cargando(txt) {
    return `<div class="cargando"><div class="vinilo">${arte({ titulo: "carga" })}</div><div>${esc(txt)}</div></div>`;
  }
  function avisoApk() {
    return st.apk ? `<div class="aviso oro"><div class="pto">${IC.flecha}</div><div class="txt"><b>Hay una versión nueva de Project Sound</b>La ${esc(st.apk)} está lista para instalar.</div><button class="btn oro" data-accion="instalar" style="height:40px;padding:0 14px">Instalar</button></div>` : "";
  }
  function avisoNuevos() {
    const n = st.todos ? candidatos().revisar.length : 0;
    return n ? `<div class="aviso"><div class="pto">${IC.lupa}</div><div class="txt"><b>${n === 1 ? "Hay 1 MP3 nuevo" : `Hay ${n} MP3 nuevos`}</b>Están fuera de tu carpeta. Revisa cuáles son tuyos.</div><button class="enlace" data-accion="irSumar">Revisar</button></div>` : "";
  }
  function vacioBiblioteca() {
    const n = st.todos ? candidatos().revisar.length : 0;
    return `<div class="vacio"><div class="vinilo">${arte({ titulo: "vacío" })}</div>
      <h2>Todavía no hay canciones en Project Sound</h2>
      <p>${n ? `Encontré ${plural(n, "MP3", "MP3")} en tu teléfono. Elige las tuyas y las junto en tu carpeta.` : "Descarga tus canciones en MP3 y después búscalas desde aquí."}</p>
      <button class="btn oro" data-accion="irSumar">${n ? "Revisar mis MP3" : "Buscar mis MP3"}</button></div>`;
  }

  // ----- inicio -----
  function saludo() {
    const h = new Date().getHours();
    return h < 6 ? "Buenas noches" : h < 13 ? "Buenos días" : h < 20 ? "Buenas tardes" : "Buenas noches";
  }

  function pantallaInicio() {
    if (st.pista === null) return cargando("Buscando tu música…");
    let h = demo() + `<div class="saludo">${saludo()}, Jota</div>` + avisoApk();
    if (!st.pista.length) return h + vacioBiblioteca();
    // seguir escuchando
    const u = mem.ultima && !st.son.activo ? deFirmas([mem.ultima.firma])[0] : null;
    if (u) {
      const pr = u.dur ? Math.min(100, (mem.ultima.pos / u.dur) * 100) : 0;
      h += `<div class="seguir" data-accion="continuar"><div class="fondo-s">${arte(u)}</div><div class="velo"></div>
        <div class="cont"><div class="e">Seguir escuchando</div><div class="t">${esc(u.titulo)}</div><div class="s">${esc(u.artista || "Tu música")}</div>
        <div class="fila-pr"><div class="pr"><i style="width:${pr}%"></i></div><span class="tt">${dur(mem.ultima.pos)} / ${dur(u.dur)}</span></div></div>
        <span class="redondo">${IC.play}</span></div>`;
    }
    // accesos
    const accesos = [
      `<button class="acceso" data-accion="verGusta"><span class="ico gusta">${IC.cora}</span><b>Me gusta</b></button>`,
      `<button class="acceso" data-accion="todoMezcla"><span class="ico mez">${IC.mezcla}</span><b>Todo en aleatorio</b></button>`,
      ...mem.listas.slice(0, 3).map((l) => `<button class="acceso" data-lista="${esc(l.id)}">${mosaico(temasLista(l))}<b>${esc(l.nombre)}</b></button>`),
    ];
    if (mem.listas.length < 2) accesos.push(`<button class="acceso" data-accion="nuevaLista"><span class="ico nueva">${IC.mas}</span><b>Crear una lista</b></button>`);
    if (accesos.length % 2) accesos.push(`<button class="acceso" data-accion="verRecien"><span class="ico recien">${IC.reloj}</span><b>Recién sumadas</b></button>`);
    h += `<div class="accesos">${accesos.join("")}</div>`;
    h += avisoNuevos();
    // escuchadas hace poco
    const rec = recientes();
    st.ctx.rec = rec;
    if (rec.length) {
      h += `<div class="seccion"><h2>Escuchadas hace poco</h2></div><div class="carrusel">${rec.map((t, i) => `<button class="tarjeta" data-ctx="rec" data-i="${i}">${arte(t)}<b>${esc(t.titulo)}</b><span>${esc(t.artista || "Tu música")}</span></button>`).join("")}</div>`;
    }
    // lo que más escuchas
    const top = masEscuchadas();
    st.ctx.top = top;
    if (top.length >= 2) {
      h += `<div class="seccion"><h2>Lo que más escuchas</h2></div><div class="ranking">${top.map((t, i) => filaTema(t, "top", i, `<span class="num">${i + 1}</span>`, `${plural(mem.plays[firma(t)], "vez", "veces")}`)).join("")}</div>`;
    }
    // recién sumadas
    const rs = recienSumadas().slice(0, 10);
    st.ctx.nuevas = rs;
    h += `<div class="seccion"><h2>Recién sumadas</h2></div><div class="carrusel">${rs.map((t, i) => `<button class="tarjeta" data-ctx="nuevas" data-i="${i}">${arte(t)}<b>${esc(t.titulo)}</b><span>${esc(t.artista || "Tu música")}</span></button>`).join("")}</div>`;
    if (mem.listas.length) {
      h += `<div class="seccion"><h2>Tus listas</h2><button class="enlace" data-accion="verListas">Ver todas</button></div><div class="carrusel">${mem.listas.map((l) => { const ts = temasLista(l); return `<button class="tarjeta" data-lista="${esc(l.id)}">${mosaico(ts)}<b>${esc(l.nombre)}</b><span>${plural(ts.length, "canción", "canciones")}</span></button>`; }).join("")}</div>`;
    }
    return h;
  }

  // ----- buscar -----
  const sinTildes = (x) => String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  function pantallaBuscar() {
    if (st.pista === null) return cargando("Buscando tu música…");
    return demo() + `<div class="cab-pant"><h1>Buscar</h1></div>
      <label class="buscar-grande">${IC.lupa}<input id="busq" type="search" placeholder="Canción, artista o letra" value="${esc(st.q || "")}" autocomplete="off"></label>
      <div id="resultados">${resultadosBuscar()}</div>`;
  }
  function resultadosBuscar() {
    const q = sinTildes((st.q || "").trim());
    if (!q) {
      const tiles = [
        ["verGusta", "Me gusta", `${plural(gustadas().length, "canción", "canciones")}`, "linear-gradient(135deg,#E0584C,#5A1512)"],
        ["verRecien", "Recién sumadas", "Lo último que pasaste", "linear-gradient(135deg,#6A4A1E,#1E1610)"],
        ["todoMezcla", "Todo en aleatorio", `${plural((st.pista || []).length, "canción", "canciones")}`, "linear-gradient(135deg,#8A6C34,#2A1E0E)"],
        ["verListas", "Tus listas", `${plural(mem.listas.length, "lista", "listas")}`, "linear-gradient(135deg,#3A1A2A,#140C12)"],
      ];
      return `<div class="seccion"><h2>Explorar</h2></div><div class="explorar">${tiles.map(([a, n, d, bg]) => `<button data-accion="${a}" style="background:${bg}">${n}<small>${esc(d)}</small></button>`).join("")}</div>`;
    }
    const canc = (st.pista || []).filter((t) => sinTildes(t.titulo + " " + t.artista + " " + t.album).includes(q));
    const porLetra = (st.pista || []).filter((t) => !canc.includes(t) && sinTildes(mem.letras[firma(t)] || letrasMp3[firma(t)]).includes(q));
    const ls = mem.listas.filter((l) => sinTildes(l.nombre).includes(q));
    const todas = canc.concat(porLetra);
    st.ctx.busq = todas;
    let h = "";
    if (ls.length) h += `<div class="seccion"><h2>Listas</h2></div><div class="lista">${ls.map((l) => { const ts = temasLista(l); return `<button class="fila" data-lista="${esc(l.id)}" style="width:100%;text-align:left">${mosaico(ts).replace('class="mosaico', 'style="width:48px;height:48px" class="mosaico')}<div class="info"><div class="t">${esc(l.nombre)}</div><div class="s">${plural(ts.length, "canción", "canciones")}</div></div></button>`; }).join("")}</div>`;
    if (todas.length) h += `<div class="seccion"><h2>Canciones</h2></div><div class="lista">${todas.map((t, i) => filaTema(t, "busq", i, "", porLetra.includes(t) ? "en la letra" : "")).join("")}</div>`;
    return h || `<div class="nada">No encontré nada con “${esc(st.q)}”. Prueba con otra palabra.</div>`;
  }

  // ----- biblioteca -----
  function biblioteca() {
    let l = (st.pista || []).slice();
    if (mem.orden === "az") l.sort((a, b) => a.titulo.localeCompare(b.titulo, "es", { sensitivity: "base" }));
    else l.sort((a, b) => b.fecha - a.fecha);
    return l;
  }
  function filtrar(l) {
    const q = st.filtro.trim().toLowerCase();
    return q ? l.filter((t) => (t.titulo + " " + t.artista + " " + t.album).toLowerCase().includes(q)) : l;
  }
  const visibles = () => biblioteca();

  function pantallaBiblioteca() {
    if (st.pista === null) return cargando("Buscando tu música…");
    if (st.lista === "gusta") return pantallaGusta();
    if (st.lista === "recien") return pantallaRecien();
    if (st.lista && lista(st.lista)) return pantallaLista(lista(st.lista));
    st.lista = null;
    let h = demo() + `<div class="cab-pant"><h1>Biblioteca</h1><button class="icono" data-accion="irBuscar" aria-label="Buscar">${IC.lupa}</button></div>` + avisoApk();
    if (!st.pista.length) return h + vacioBiblioteca();
    const v = mem.vista;
    h += `<div class="chips">${[["canciones", "Canciones", IC.nota], ["gusta", "Me gusta", IC.cora], ["listas", "Listas", IC.listas]].map(([k, n, ic]) => `<button class="chip${v === k ? " on" : ""}" data-vista="${k}">${ic}${n}</button>`).join("")}</div>`;
    if (v === "listas") return h + pantallaListas();
    if (v === "gusta") {
      const g = gustadas();
      st.ctx.gusta = g;
      return h + (g.length ? cabGusta(g) + `<div class="lista">${g.map((t, i) => filaTema(t, "gusta", i)).join("")}</div>`
        : `<div class="vacio"><h2>Todavía no marcaste ninguna</h2><p>Toca el corazón mientras suena una canción, o en su menú, y aparece aquí.</p></div>`);
    }
    const lib = biblioteca();
    const ms = lib.reduce((a, t) => a + (t.dur || 0), 0);
    h += `<div class="botones-lista"><button class="btn play" data-accion="todo">${IC.play}Reproducir</button><button class="btn linea" data-accion="todoMezcla">${IC.mezcla}Aleatorio</button></div>`;
    h += avisoNuevos();
    h += `<div class="cuenta-lista"><span>${plural(lib.length, "canción", "canciones")} · ${total(ms)}</span><button data-accion="orden">Ordenar: <b>${mem.orden === "az" ? "A–Z" : "Recientes"}</b></button></div>`;
    h += `<div class="lista" id="lista">${listaTodas()}</div>`;
    return h;
  }
  function listaTodas() {
    const vis = visibles();
    st.ctx.todas = vis;
    return vis.map((t, i) => filaTema(t, "todas", i)).join("") || `<div class="nada">Ninguna canción coincide con “${esc(st.filtro)}”.</div>`;
  }

  function cabGusta(g) {
    const ms = g.reduce((a, t) => a + (t.dur || 0), 0);
    return `<div class="cab-lista"><div class="portada-g" style="background:linear-gradient(135deg,#E0584C,#5A1512)">${IC.cora}</div>
      <div class="info"><div class="e">Lista</div><h1>Canciones que te gustan</h1><div class="s">${plural(g.length, "canción", "canciones")} · ${total(ms)}</div></div></div>
      <div class="botones-lista"><button class="btn play" data-accion="tocarCtx" data-c="gusta">${IC.play}Reproducir</button><button class="btn linea" data-accion="mezclarCtx" data-c="gusta">${IC.mezcla}Aleatorio</button></div>`;
  }

  function pantallaGusta() {
    const g = gustadas();
    st.ctx.gusta = g;
    return `<button class="volver" data-accion="cerrarLista">${IC.atras}Biblioteca</button>` + cabGusta(g) +
      (g.length ? `<div class="lista">${g.map((t, i) => filaTema(t, "gusta", i)).join("")}</div>` : `<div class="nada">Toca el corazón de una canción para guardarla aquí.</div>`);
  }

  function pantallaRecien() {
    const l = recienSumadas();
    st.ctx.nuevas = l;
    return `<button class="volver" data-accion="cerrarLista">${IC.atras}Inicio</button>
      <div class="cab-lista"><div class="portada-g" style="background:linear-gradient(135deg,#5A3C8A,#1E1A30)">${IC.reloj.replace("<svg", '<svg style="fill:none;stroke:#fff;stroke-width:1.9;stroke-linecap:round"')}</div>
      <div class="info"><div class="e">Lista</div><h1>Recién sumadas</h1><div class="s">Lo último que pasaste a Project Sound</div></div></div>
      <div class="botones-lista"><button class="btn play" data-accion="tocarCtx" data-c="nuevas">${IC.play}Reproducir</button><button class="btn linea" data-accion="mezclarCtx" data-c="nuevas">${IC.mezcla}Aleatorio</button></div>
      <div class="lista">${l.map((t, i) => filaTema(t, "nuevas", i)).join("")}</div>`;
  }

  function pantallaListas() {
    let h = `<div class="lista"><button class="fila" data-accion="nuevaLista" style="width:100%;text-align:left"><span class="acceso" style="width:50px;height:50px;border-radius:10px;padding:0"><span class="ico nueva" style="width:50px;height:50px">${IC.mas}</span></span><div class="info"><div class="t">Crear una lista</div><div class="s">Junta las canciones como quieras</div></div></button>`;
    h += `<button class="fila" data-accion="verGusta" style="width:100%;text-align:left"><span class="ico gusta" style="width:50px;height:50px;border-radius:10px;display:grid;place-items:center">${IC.cora.replace("<svg", '<svg style="width:22px;height:22px;fill:#fff"')}</span><div class="info"><div class="t">Canciones que te gustan</div><div class="s">${plural(gustadas().length, "canción", "canciones")}</div></div></button>`;
    h += mem.listas.map((l) => { const ts = temasLista(l); return `<button class="fila" data-lista="${esc(l.id)}" style="width:100%;text-align:left">${mosaico(ts).replace('class="mosaico', 'style="width:50px;height:50px" class="mosaico')}<div class="info"><div class="t">${esc(l.nombre)}</div><div class="s">${plural(ts.length, "canción", "canciones")} · ${total(ts.reduce((a, t) => a + (t.dur || 0), 0))}</div></div></button>`; }).join("");
    return h + `</div>`;
  }

  function pantallaLista(l) {
    const ts = temasLista(l);
    const c = "lista:" + l.id;
    st.ctx[c] = ts;
    const ms = ts.reduce((a, t) => a + (t.dur || 0), 0);
    return `<button class="volver" data-accion="cerrarLista">${IC.atras}Biblioteca</button>
      <div class="cab-lista">${mosaico(ts)}<div class="info"><div class="e">Tu lista</div><h1>${esc(l.nombre)}</h1><div class="s">${plural(ts.length, "canción", "canciones")}${ts.length ? " · " + total(ms) : ""}</div></div></div>
      <div class="botones-lista"><button class="btn play" data-accion="tocarCtx" data-c="${esc(c)}"${ts.length ? "" : " disabled"}>${IC.play}Reproducir</button>
        <button class="btn linea" data-accion="mezclarCtx" data-c="${esc(c)}"${ts.length ? "" : " disabled"}>${IC.mezcla}Aleatorio</button>
        <button class="icono" data-accion="menuLista" aria-label="Opciones de la lista">${IC.puntos.replace("<svg", '<svg style="fill:currentColor;stroke:none"')}</button></div>
      <div class="pad" style="margin-bottom:8px"><button class="btn linea ancho" data-accion="sumarALista">${IC.mas}Agregar canciones</button></div>
      <div class="lista">${ts.map((t, i) => filaTema(t, c, i)).join("") || `<div class="nada">Esta lista está vacía. Toca Agregar canciones.</div>`}</div>`;
  }

  function filaTema(t, ctx, i, antes = "", extra = "") {
    const on = st.son.activo && st.son.key === t.key;
    const ondas = on ? `<span class="ondas${st.son.sonando ? "" : " quieta"}"><i></i><i></i><i></i></span>` : "";
    const cora = meGusta(t) ? IC.cora.replace("<svg", '<svg class="cora"') : "";
    return `<div class="fila${on ? " on" : ""}" data-key="${esc(t.key)}" data-ctx="${esc(ctx)}" data-i="${i}">
      ${antes}${arte(t)}
      <div class="info"><div class="t">${ondas}${esc(t.titulo)}</div><div class="s">${cora}${esc(t.artista || "Tu música")}${extra ? " · " + esc(extra) : ""}</div></div>
      <span class="dur">${dur(t.dur)}</span>
      <button class="mas" data-mas="${esc(t.key)}" data-ctx="${esc(ctx)}" aria-label="Opciones">${IC.puntos}</button></div>`;
  }

  /** Un solo manejador de toques para Inicio y Biblioteca. */
  function ligarComun() {
    const s = $("#screen");
    const f = $("#filtro");
    if (f) f.oninput = () => { st.filtro = f.value; $("#lista").innerHTML = listaTodas(); };
    const bq = $("#busq");
    if (bq) bq.oninput = () => { st.q = bq.value; $("#resultados").innerHTML = resultadosBuscar(); };
    s.onclick = (e) => {
      const m = e.target.closest("[data-mas]");
      if (m) { menuTema(m.dataset.mas, m.dataset.ctx); return; }
      const vi = e.target.closest("[data-vista]");
      if (vi) { mem.vista = vi.dataset.vista; guardar(); pintar(); return; }
      const li = e.target.closest("[data-lista]");
      if (li) { abrirLista(li.dataset.lista); return; }
      const a = e.target.closest("[data-accion]");
      if (a) { accion(a.dataset.accion, a.dataset.c); return; }
      const fila = e.target.closest("[data-ctx][data-i]");
      if (!fila) return;
      const l = st.ctx[fila.dataset.ctx] || [];
      const i = +fila.dataset.i;
      if (fila.dataset.key && st.son.activo && st.son.key === fila.dataset.key) { abrirSonando(); return; }
      if (l[i]) tocar(l, i, false, false, fila.dataset.ctx);
    };
  }

  function abrirLista(id) {
    st.lista = id;
    st.tab = "biblioteca";
    $("#screen").scrollTop = 0;
    pintar();
  }

  function accion(a, c) {
    const lib = biblioteca();
    switch (a) {
      case "instalar": N.installUpdate(); break;
      case "irBuscar": ir("buscar"); setTimeout(() => { const b = $("#busq"); if (b) b.focus(); }, 80); break;
      case "irSumar": ir("sumar"); break;
      case "todo": tocar(lib, 0, false, false, "todas"); break;
      case "todoMezcla": if (lib.length) tocar(lib, Math.floor(Math.random() * lib.length), true, false, "todas"); break;
      case "orden": mem.orden = mem.orden === "az" ? "recientes" : "az"; guardar(); pintar(); break;
      case "continuar": continuar(); break;
      case "verGusta": abrirLista("gusta"); break;
      case "verRecien": abrirLista("recien"); break;
      case "verListas": st.lista = null; mem.vista = "listas"; ir("biblioteca"); break;
      case "cerrarLista": { const vino = st.lista === "recien"; st.lista = null; vino ? ir("inicio") : pintar(); break; }
      case "nuevaLista": nombrarLista(null); break;
      case "menuLista": menuLista(); break;
      case "sumarALista": elegirParaLista(st.lista); break;
      case "tocarCtx": { const l = st.ctx[c] || []; if (l.length) tocar(l, 0, false, false, c); break; }
      case "mezclarCtx": { const l = st.ctx[c] || []; if (l.length) tocar(l, Math.floor(Math.random() * l.length), true, false, c); break; }
    }
  }

  // ---------- listas propias ----------
  function nombrarLista(id, luegoAgregar) {
    const l = id ? lista(id) : null;
    hoja(`<div class="asa"></div><h3>${l ? "Cambiar el nombre" : "Nueva lista"}</h3>
      <p class="sub">${l ? "Ponle el nombre que quieras." : "Por ejemplo, Para entrenar o Lo nuevo de enero."}</p>
      <input class="campo" id="nombreLista" maxlength="40" placeholder="Nombre de la lista" value="${esc(l ? l.nombre : "")}" autocomplete="off">
      <div class="botonera"><button class="btn oro ancho" id="ok">${l ? "Guardar" : "Crear lista"}</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
    const inp = $("#nombreLista");
    setTimeout(() => inp.focus(), 250);
    $("#cancelar").onclick = cerrarHoja;
    const ok = () => {
      const nombre = inp.value.trim() || `Mi lista ${mem.listas.length + 1}`;
      if (l) l.nombre = nombre;
      else {
        const nueva = { id: "l" + Date.now().toString(36), nombre, temas: [], fecha: Date.now() };
        if (luegoAgregar) nueva.temas.push(luegoAgregar);
        mem.listas.unshift(nueva);
        guardar();
        cerrarHoja();
        if (luegoAgregar) { toast(`Agregada a ${nombre}`); pintar(); return; }
        abrirLista(nueva.id);
        setTimeout(() => elegirParaLista(nueva.id), 350);
        return;
      }
      guardar();
      cerrarHoja();
      pintar();
    };
    $("#ok").onclick = ok;
    inp.onkeydown = (e) => { if (e.key === "Enter") ok(); };
  }

  function menuLista() {
    const l = lista(st.lista);
    if (!l) return;
    hoja(`<div class="asa"></div><h3>${esc(l.nombre)}</h3><p class="sub">${plural(l.temas.length, "canción", "canciones")}</p>
      <button class="menu-item" id="mRen">${IC.lapiz}Cambiar el nombre</button>
      <button class="menu-item peligro" id="mBorrar">${IC.basura}Borrar la lista</button>`);
    $("#mRen").onclick = () => nombrarLista(l.id);
    $("#mBorrar").onclick = () => {
      hoja(`<div class="asa"></div><h3>¿Borrar “${esc(l.nombre)}”?</h3><p class="sub">Solo se borra la lista. Tus canciones siguen en Project Sound.</p>
        <div class="botonera"><button class="btn rojo ancho" id="ok">Borrar la lista</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
      $("#cancelar").onclick = cerrarHoja;
      $("#ok").onclick = () => { mem.listas = mem.listas.filter((x) => x.id !== l.id); st.lista = null; mem.vista = "listas"; guardar(); cerrarHoja(); pintar(); toast("Lista borrada"); };
    };
  }

  function elegirParaLista(id) {
    const l = lista(id);
    if (!l) return;
    const ya = new Set(l.temas);
    const sel = new Set();
    const opciones = biblioteca().filter((t) => !ya.has(firma(t)));
    if (!opciones.length) { toast("Ya están todas tus canciones en esta lista"); return; }
    const filas = (q) => opciones.filter((t) => !q || (t.titulo + " " + t.artista).toLowerCase().includes(q)).map((t) => `<div class="cand${sel.has(firma(t)) ? " sel" : ""}" data-f="${esc(firma(t))}"><span class="caja">${IC.check}</span>${arte(t).replace('class="arte ', 'style="width:44px;height:44px" class="arte ')}<div class="info"><div class="t">${esc(t.titulo)}</div><div class="s">${esc(t.artista || "Tu música")} · ${dur(t.dur)}</div></div></div>`).join("");
    hoja(`<div class="asa"></div><h3>Agregar a ${esc(l.nombre)}</h3>
      <label class="buscador" style="display:block;margin:6px 0 10px">${IC.lupa}<input id="bq" type="search" placeholder="Buscar" autocomplete="off"></label>
      <div class="elegir" id="elegir">${filas("")}</div>
      <div class="botonera"><button class="btn oro ancho" id="ok" disabled>Agregar</button></div>`);
    const ok = $("#ok");
    $("#bq").oninput = (e) => { $("#elegir").innerHTML = filas(e.target.value.trim().toLowerCase()); };
    $("#elegir").onclick = (e) => {
      const c = e.target.closest(".cand");
      if (!c) return;
      const f = c.dataset.f;
      sel.has(f) ? sel.delete(f) : sel.add(f);
      c.classList.toggle("sel", sel.has(f));
      ok.disabled = !sel.size;
      ok.textContent = sel.size ? `Agregar ${plural(sel.size, "canción", "canciones")}` : "Agregar";
    };
    ok.onclick = () => {
      // se agregan en el orden de la biblioteca
      for (const t of opciones) if (sel.has(firma(t))) l.temas.push(firma(t));
      guardar();
      cerrarHoja();
      pintar();
      toast(`${plural(sel.size, "canción agregada", "canciones agregadas")}`);
    };
  }

  function elegirLista(t) {
    const f = firma(t);
    hoja(`<div class="asa"></div><h3>Agregar a una lista</h3><p class="sub">${esc(t.titulo)}</p>
      <button class="menu-item" id="nueva">${IC.mas}Nueva lista</button>
      ${mem.listas.map((l) => `<button class="menu-item" data-l="${esc(l.id)}">${mosaico(temasLista(l)).replace('class="mosaico', 'style="width:36px;height:36px" class="mosaico')}${esc(l.nombre)}${l.temas.includes(f) ? ` <span style="color:var(--tenue);font-weight:600;font-size:13px">ya está</span>` : ""}</button>`).join("")}`);
    $("#nueva").onclick = () => nombrarLista(null, f);
    $$("#sheet [data-l]").forEach((b) => b.onclick = () => {
      const l = lista(b.dataset.l);
      if (!l) return;
      if (!l.temas.includes(f)) l.temas.push(f);
      guardar();
      cerrarHoja();
      toast(`Agregada a ${l.nombre}`);
      if (st.tab !== "sumar") pintar();
    });
  }

  function pantallaSumar() {
    if (st.todos === null || st.pista === null) return cargando("Buscando los MP3 de tu teléfono…");
    const c = candidatos();
    let h = demo() + `<div class="intro"><h1>Sumar a Project Sound</h1>`;
    if (!c.revisar.length) {
      h += `<p>${st.todos.filter((t) => !t.enPista).length ? "No hay MP3 nuevos por revisar. Todo lo que encontré ya está en Project Sound o lo descartaste." : "No encontré MP3 fuera de tu carpeta. Cuando descargues canciones nuevas, aparecen aquí."}</p></div>
        <div class="pad"><button class="btn linea ancho" id="rebuscar">${IC.lupa}Buscar de nuevo</button></div>`;
    } else {
      h += `<p>Encontré ${plural(c.revisar.length, "MP3", "MP3")} fuera de tu carpeta. Deja marcadas tus canciones y quita lo que no es música, como notas de voz.</p></div>
      <div class="barra-sel"><div class="cuenta"><b>${st.sel.size}</b> de ${c.revisar.length} marcadas</div>
        <button class="enlace" id="todas">${st.sel.size === c.revisar.length ? "Ninguna" : "Marcar todas"}</button>
        <button class="enlace" id="rebuscar">Buscar de nuevo</button></div>
      <div class="lista" id="cands">${c.revisar.map(filaCand).join("")}</div>`;
    }
    if (c.ya.length) {
      h += `<div class="plegado"><div class="fila-p"><span>${c.ya.length === 1 ? "1 MP3 ya tiene su copia en Project Sound." : `${c.ya.length} MP3 ya tienen su copia en Project Sound.`}</span>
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
    d.innerHTML = `<button class="btn oro ancho" id="pasar">${IC.carpeta.replace("<svg", '<svg style="fill:none;stroke:#1A1306;stroke-width:1.9"')}Pasar ${plural(n, "canción", "canciones")} a Project Sound</button>`;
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
      $("#pasar").lastChild.textContent = `Pasar ${plural(st.sel.size, "canción", "canciones")} a Project Sound`;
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
      <p class="sub">${peso(pesoTotal)} en total. Así quedan todas juntas y Project Sound las encuentra siempre.</p>
      <div class="destino">${IC.carpeta}<div><b>Música › Project Sound</b><span>Music/Project Sound en la memoria del teléfono</span></div></div>
      <button class="opcion${st.mover ? " on" : ""}" data-modo="mover"><span class="punto"></span><div><b>Mover</b><span>Se copian a Project Sound y después Android te pregunta si borra los originales. Así no quedan repetidas.</span></div></button>
      <button class="opcion${st.mover ? "" : " on"}" data-modo="copiar"><span class="punto"></span><div><b>Copiar</b><span>Se copian a Project Sound y los originales se quedan donde están.</span></div></button>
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
    if (!c.firstChild) c.innerHTML = `<div class="caja-p"><div class="vinilo">${arte({ titulo: "Project Sound" })}</div><h3>Pasando tus canciones</h3><p id="capaTxt"></p><div class="bar"><i id="capaBar"></i></div></div>`;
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
    let msg = n ? `Listo: ${plural(n, "canción", "canciones")} en Project Sound` : "No pude pasar ninguna canción";
    if (r.fallas) msg += `. ${plural(r.fallas, "no se pudo copiar", "no se pudieron copiar")}`;
    toast(msg);
    if (n && !r.mover) { st.tab = "biblioteca"; st.lista = null; mem.vista = "canciones"; }
    pedirListas(true);
  };

  window.__onBorrado = (motivo, ok) => {
    if (motivo === "mover") {
      toast(ok ? "Listo. Tus canciones quedaron solo en Project Sound" : "Se copiaron a Project Sound. Los originales se quedaron donde estaban");
      st.tab = "biblioteca"; st.lista = null; mem.vista = "canciones";
    } else if (motivo === "quitar") {
      if (ok) toast("Quitada de Project Sound");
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
      <p class="sub">Ya tienes ${ya.length === 1 ? "su copia" : "sus copias"} en Project Sound, así que solo se borra lo repetido. Android te va a pedir que lo confirmes.</p>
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
  function menuTema(key, ctx) {
    const t = (st.pista || []).find((x) => x.key === key);
    if (!t) return;
    const enLista = ctx && ctx.startsWith("lista:") ? lista(ctx.slice(6)) : null;
    const g = meGusta(t);
    hoja(`<div class="asa"></div>
      <div class="cab-tema">${arte(t)}<div><b>${esc(t.titulo)}</b><span>${esc(t.artista || "Tu música")} · ${dur(t.dur)} · ${peso(t.size)}</span></div></div>
      <button class="menu-item" id="mGusta">${IC.cora.replace("<svg", `<svg style="${g ? "fill:var(--rojo);stroke:var(--rojo)" : ""}"`)}${g ? "Quitar de Me gusta" : "Me gusta"}</button>
      <button class="menu-item" id="mDespues">${IC.despues}Reproducir a continuación</button>
      <button class="menu-item" id="mCola">${IC.cola}Agregar a la cola</button>
      <button class="menu-item" id="mLista">${IC.aLista}Agregar a una lista</button>
      <button class="menu-item" id="mEditar">${IC.lapiz}Editar título y portada</button>
      <button class="menu-item" id="mLetra">${IC.letra}${letraDe(t) ? "Editar la letra" : "Agregar la letra"}</button>
      <button class="menu-item" id="mComp">${IC.compartir}Compartir</button>
      ${enLista ? `<button class="menu-item" id="mSacar">${IC.x}Quitar de esta lista</button>` : ""}
      <button class="menu-item peligro" id="mQuitar">${IC.basura}Quitar de Project Sound</button>`);
    $("#mGusta").onclick = () => { cerrarHoja(); alternarGusta(t); pintar(); if (st.abierto) pintarSonando(); };
    $("#mDespues").onclick = () => { cerrarHoja(); encolar(t, true); };
    $("#mCola").onclick = () => { cerrarHoja(); encolar(t, false); };
    $("#mLista").onclick = () => elegirLista(t);
    $("#mComp").onclick = () => { cerrarHoja(); N.compartir(t.uri, t.titulo); };
    $("#mEditar").onclick = () => editarTema(t);
    $("#mLetra").onclick = () => editarLetra(t);
    if (enLista) $("#mSacar").onclick = () => {
      const f = firma(t);
      const i = enLista.temas.indexOf(f);
      if (i >= 0) enLista.temas.splice(i, 1);
      guardar(); cerrarHoja(); pintar();
      toast(`Quitada de ${enLista.nombre}`, "Deshacer", () => { enLista.temas.splice(i, 0, f); guardar(); pintar(); });
    };
    $("#mQuitar").onclick = () => {
      hoja(`<div class="asa"></div><h3>¿Quitar “${esc(t.titulo)}”?</h3>
        <p class="sub">Se borra el archivo de la carpeta Música › Project Sound. Android te va a pedir que lo confirmes.</p>
        <div class="botonera"><button class="btn rojo ancho" id="ok">Quitar de Project Sound</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
      $("#cancelar").onclick = cerrarHoja;
      $("#ok").onclick = () => {
        cerrarHoja();
        if (st.son.activo && st.son.key === t.key) N.siguiente();
        N.quitar(JSON.stringify([t.uri]), "quitar");
      };
    };
  }

  function encolar(t, despues) {
    N.encolar(JSON.stringify(paraCola(t)), despues);
    vibrar(10);
    toast(despues ? "Suena a continuación" : "Agregada a la cola");
    setTimeout(leerEstado, 200);
  }

  // ---------- editar título y portada ----------
  function aplicarCambios(l) {
    for (const t of l) {
      const c = mem.edit[firma(t)];
      t.tituloArchivo = t.tituloArchivo || t.titulo;
      t.artistaArchivo = t.artistaArchivo != null ? t.artistaArchivo : t.artista;
      t.titulo = c && c.titulo ? c.titulo : t.tituloArchivo;
      t.artista = c && c.artista != null ? c.artista : artistaBase(t);
      t.pv = c && c.pv ? c.pv : 0;
    }
  }

  /** El artista que lleva una canción sin cambios propios: tu nombre si está en Project Sound. */
  function artistaBase(t) { return t.enPista && mem.artista ? mem.artista : (t.artistaArchivo || ""); }

  /** Achica la foto a 800 px y la deja en JPEG. */
  function leerFoto(file) {
    return new Promise((ok, mal) => {
      const r = new FileReader();
      r.onerror = mal;
      r.onload = () => {
        const img = new Image();
        img.onerror = mal;
        img.onload = () => {
          const lado = Math.min(img.width, img.height);
          const k = Math.min(1, 800 / lado);
          const c = document.createElement("canvas");
          c.width = c.height = Math.round(lado * k);
          const g = c.getContext("2d");
          // recorte cuadrado al centro
          g.drawImage(img, (img.width - lado) / 2, (img.height - lado) / 2, lado, lado, 0, 0, c.width, c.height);
          ok(c.toDataURL("image/jpeg", 0.88));
        };
        img.src = r.result;
      };
      r.readAsDataURL(file);
    });
  }

  function editarTema(t) {
    const f = firma(t);
    const c = mem.edit[f] || {};
    let foto = null, quitarFoto = false;
    const vista = () => foto ? `<div class="arte" style="--h1:0;--h2:0"><img class="ok" alt="" src="${foto}"></div>` : quitarFoto ? arte(Object.assign({}, t, { pv: 0, sinPropia: true })) : arte(t);
    hoja(`<div class="asa"></div><h3>Editar canción</h3>
      <p class="sub">Los cambios se ven en Project Sound, en la notificación y en el widget. El archivo MP3 no se toca.</p>
      <div class="editar-portada"><div id="ePrev">${vista()}</div>
        <div><button class="btn linea" id="eFoto">${IC.lapiz}Cambiar portada</button>
        ${c.pv ? `<button class="enlace" id="eSinFoto" style="display:block;margin-top:8px">Usar la portada del MP3</button>` : ""}
        <input type="file" id="eArchivo" accept="image/*" hidden></div></div>
      <label class="lbl">Título</label><input class="campo" id="eTitulo" maxlength="80" value="${esc(t.titulo)}" autocomplete="off">
      <label class="lbl">Artista</label><input class="campo" id="eArtista" maxlength="60" value="${esc(t.artista)}" placeholder="Tu nombre de artista" autocomplete="off">
      ${c.titulo || c.artista != null ? `<button class="enlace" id="eOriginal" style="margin-top:10px">Volver a lo que dice el archivo</button>` : ""}
      <div class="botonera"><button class="btn oro ancho" id="ok">Guardar</button><button class="btn linea ancho" id="cancelar">Cancelar</button></div>`);
    $("#cancelar").onclick = cerrarHoja;
    $("#eFoto").onclick = () => $("#eArchivo").click();
    $("#eArchivo").onchange = async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      try { foto = await leerFoto(file); quitarFoto = false; $("#ePrev").innerHTML = vista(); }
      catch (e) { toast("No pude abrir esa imagen"); }
    };
    const sf = $("#eSinFoto"); if (sf) sf.onclick = () => { quitarFoto = true; foto = null; $("#ePrev").innerHTML = vista(); };
    const eo = $("#eOriginal"); if (eo) eo.onclick = () => { $("#eTitulo").value = t.tituloArchivo || t.titulo; $("#eArtista").value = artistaBase(t); };
    $("#ok").onclick = () => {
      const titulo = $("#eTitulo").value.trim();
      const artista = $("#eArtista").value.trim();
      const n = Object.assign({}, c);
      if (titulo && titulo !== t.tituloArchivo) n.titulo = titulo; else delete n.titulo;
      if (artista !== artistaBase(t)) n.artista = artista; else delete n.artista;
      if (foto) {
        if (!N.guardarPortada(t.vol, t.id, foto)) { toast("No pude guardar la portada"); return; }
        n.pv = Date.now();
        if (!enTelefono) simPortadas[t.key] = foto;
      } else if (quitarFoto) { N.quitarPortada(t.vol, t.id); delete n.pv; delete simPortadas[t.key]; }
      if (Object.keys(n).length) mem.edit[f] = n; else delete mem.edit[f];
      guardar();
      aplicarCambios(st.pista || []);
      aplicarCambios(st.todos || []);
      try { N.temaCambiado(t.key, t.titulo, t.artista); } catch (e) {}
      cerrarHoja();
      toast("Cambios guardados");
      pintar();
      if (st.abierto) pintarSonando();
    };
  }

  // ---------- letras ----------
  function editarLetra(t) {
    const f = firma(t);
    hoja(`<div class="asa"></div><h3>Letra de “${esc(t.titulo)}”</h3>
      <p class="sub">${!mem.letras[f] && letraDe(t) ? "Esta es la letra que trae el MP3. Puedes corregirla aquí." : "Pega la letra que te da Suno. Los títulos entre corchetes, como [Coro], se ven más chicos."}</p>
      <textarea class="campo area" id="tLetra" placeholder="Pega aquí la letra">${esc(letraDe(t))}</textarea>
      <div class="botonera"><button class="btn oro ancho" id="ok">Guardar letra</button>
      ${mem.letras[f] ? `<button class="btn linea ancho" id="borrarL">Quitar la letra</button>` : `<button class="btn linea ancho" id="cancelar">Cancelar</button>`}</div>`);
    const c = $("#cancelar"); if (c) c.onclick = cerrarHoja;
    const b = $("#borrarL"); if (b) b.onclick = () => { delete mem.letras[f]; delete mem.tiempos[f]; guardar(); cerrarHoja(); toast("Letra quitada"); if (st.abierto) pintarSonando(); };
    $("#ok").onclick = () => {
      const v = $("#tLetra").value.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim();
      if (v !== (mem.letras[f] || "")) delete mem.tiempos[f];   // letra nueva: los tiempos marcados antes ya no sirven
      if (v) mem.letras[f] = v.slice(0, 20000); else delete mem.letras[f];
      guardar();
      cerrarHoja();
      toast(v ? "Letra guardada" : "Letra quitada");
      if (st.abierto) { st.verLetra = !!v; pintarSonando(); }
    };
  }

  /** Separa la letra en partes: títulos [Coro], líneas y espacios. Entiende el formato LRC [01:23.45]. */
  const letrasMp3 = {};
  /** La letra pegada por ti o, si no hay, la que Suno guardó dentro del MP3. */
  function letraDe(t) {
    if (!t || !t.nombre) return "";
    const f = firma(t);
    if (mem.letras[f]) return mem.letras[f];
    if (!(f in letrasMp3)) { try { letrasMp3[f] = N.letraMp3 ? (N.letraMp3(t.uri) || "") : ""; } catch (e) { letrasMp3[f] = ""; } }
    return letrasMp3[f];
  }

  function partesLetra(texto) {
    const out = [];
    for (const l of String(texto || "").split("\n")) {
      let s = l.trim();
      let ms = null;
      const lrc = /^\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*/.exec(s);
      if (lrc) {
        ms = (+lrc[1] * 60 + +lrc[2]) * 1000 + (lrc[3] ? +lrc[3].padEnd(3, "0") : 0);
        s = s.slice(lrc[0].length);
      }
      if (!s) { out.push({ tipo: "espacio" }); continue; }
      if (/^\[.*\]$/.test(s)) { out.push({ tipo: "parte", txt: s.slice(1, -1) }); continue; }
      out.push({ tipo: "linea", txt: s, ms });
    }
    return out;
  }
  const lineasDe = (texto) => partesLetra(texto).filter((p) => p.tipo === "linea");

  /** Los tiempos de cada línea: marcados al sincronizar, los del formato LRC, o null si no hay. */
  function tiemposDe(f, texto) {
    const ls = lineasDe(texto);
    const m = mem.tiempos[f];
    if (m && m.n === ls.length && m.t.some((x) => x != null)) return rellenar(m.t);
    if (ls.some((l) => l.ms != null)) return rellenar(ls.map((l) => l.ms));
    return null;
  }
  /** Las líneas sin tiempo quedan repartidas entre las vecinas que sí tienen. */
  function rellenar(t) {
    const r = t.slice();
    let ult = -1;
    for (let i = 0; i <= r.length; i++) {
      if (i < r.length && r[i] == null) continue;
      if (ult >= 0 && i - ult > 1 && i < r.length) for (let k = ult + 1; k < i; k++) r[k] = r[ult] + (r[i] - r[ult]) * (k - ult) / (i - ult);
      ult = i;
    }
    for (let i = 0; i < r.length; i++) if (r[i] == null) r[i] = i ? r[i - 1] + 2500 : 0;
    return r;
  }

  function htmlLetra(texto) {
    let n = -1;
    return partesLetra(texto).map((p) => {
      if (p.tipo === "espacio") return `<div class="l-espacio"></div>`;
      if (p.tipo === "parte") return `<div class="l-parte">${esc(p.txt)}</div>`;
      n++;
      return `<div class="l-linea" data-n="${n}">${esc(p.txt)}</div>`;
    }).join("");
  }

  /** Sin tiempos marcados: calcula dónde va según el largo de cada línea, un poco adelantada. */
  function lineaEstimada(lineas, pos, durMs) {
    const inicio = Math.min(12000, durMs * 0.06), fin = durMs * 0.93;
    const pesos = lineas.map((l) => Math.max(8, l.textContent.length));
    const total = pesos.reduce((a, b) => a + b, 0);
    const p = (pos + 1500 - inicio) / Math.max(1, fin - inicio);
    if (p <= 0) return 0;
    let acum = 0;
    for (let i = 0; i < pesos.length; i++) { acum += pesos[i] / total; if (p < acum) return i; }
    return pesos.length - 1;
  }

  let letraTocada = 0, lineaAntes = -1;
  /** La letra avanza sola con la canción, salvo que la estés moviendo con el dedo. */
  function seguirLetra(forzar) {
    const e = st.son;
    const box = $("#letraTxt");
    if (!box || !e.dur || st.sync) return;
    const lineas = $$(".l-linea", box);
    if (!lineas.length) return;
    const t = temaDe(e);
    const tiempos = t.nombre ? tiemposDe(firma(t), letraDe(t)) : null;
    let i;
    if (tiempos) { i = 0; for (let k = 0; k < tiempos.length; k++) if (tiempos[k] <= e.pos + 250) i = k; }
    else i = lineaEstimada(lineas, e.pos, e.dur);
    if (i === lineaAntes && !forzar) return;
    lineaAntes = i;
    lineas.forEach((l, k) => { l.classList.toggle("ya", k < i); l.classList.toggle("ahora", k === i); });
    if (Date.now() - letraTocada < 4000) return;
    const objetivo = lineas[i].offsetTop - box.clientHeight * 0.32;
    box.scrollTo({ top: Math.max(0, objetivo), behavior: "smooth" });
  }

  // ----- sincronizar escuchando la canción -----
  st.voz = (() => { try { return JSON.parse(N.vozEstado ? N.vozEstado() : "{}"); } catch (e) { return {}; } })();
  const MB = (b) => Math.round((b || 0) / 1048576);
  const vozListo = () => st.voz.modelo === "listo";
  const escuchandoEsta = (f) => st.voz.fase === "escuchando" && st.voz.key === f;

  function estadoLetra(t, letra) {
    const f = firma(t);
    if (escuchandoEsta(f)) return `Escuchando la canción · ${Math.round((st.voz.avance || 0) * 100)}%`;
    if (st.voz.fase === "bajando") return `Bajando el reconocedor · ${st.voz.total ? Math.round(st.voz.bajado / st.voz.total * 100) : 0}%`;
    const m = mem.tiempos[f];
    if (tiemposDe(f, letra)) return m && m.auto ? "Sincronizada escuchando tu voz" : "Letra sincronizada";
    return "Letra";
  }

  /** Con el reconocedor listo, la letra sin tiempos se sincroniza sola la primera vez que la abres. */
  function vozAuto(t, letra) {
    const f = firma(t);
    if (!t.uri || tiemposDe(f, letra) || mem.vozFallo && mem.vozFallo[f] === letra.length) return;
    if (aplicarPalabras(t, false)) return;
    if (vozListo() && !st.voz.fase) { try { N.vozEscuchar(f, t.uri); } catch (e) {} }
  }

  /** Empareja lo que oyó el teléfono con la letra. Devuelve true si quedó sincronizada. */
  function aplicarPalabras(t, avisarSiFalla) {
    const f = firma(t), letra = letraDe(t);
    let pal = null;
    try { const x = N.vozPalabras ? N.vozPalabras(f) : ""; pal = x ? JSON.parse(x) : null; } catch (e) { pal = null; }
    if (!pal || !letra) return false;
    const tiempos = window.Sincro ? window.Sincro.alinear(letra, pal) : null;
    if (!tiempos || tiempos.length !== lineasDe(letra).length) {
      mem.vozFallo = mem.vozFallo || {}; mem.vozFallo[f] = letra.length; guardar();
      if (avisarSiFalla) toast("No encontré esta letra en la canción. Revisa que sea la de este tema.");
      return false;
    }
    mem.tiempos[f] = { n: tiempos.length, t: tiempos, auto: true };
    if (mem.vozFallo) delete mem.vozFallo[f];
    guardar();
    lineaAntes = -1;
    return true;
  }

  window.__onVoz = (txt) => {
    let v = {};
    try { v = JSON.parse(txt); } catch (e) { return; }
    const antes = st.voz;
    st.voz = Object.assign({}, st.voz, v);
    if (v.tipo === "modelo") { st.voz.modelo = "listo"; toast("Reconocedor de voz listo"); }
    if (v.tipo === "error") {
      const m = { "sin internet": "No hay internet. Sigo cuando vuelva la conexión: toca Sincronizar otra vez.", espacio: "No hay espacio suficiente en el teléfono para el reconocedor.", memoria: "El teléfono se quedó sin memoria para escuchar la canción." };
      toast(m[v.error] || "No pude terminar. Prueba otra vez.");
    }
    if (v.tipo === "palabras") {
      const t = (st.pista || []).find((x) => firma(x) === v.key) || (st.todos || []).find((x) => firma(x) === v.key);
      if (t && aplicarPalabras(t, true)) toast(`“${t.titulo}” quedó sincronizada`);
    }
    const e = $("#lEstado");
    if (st.abierto && st.verLetra) {
      const t = temaDe(st.son);
      if (v.tipo !== "estado" || (antes.fase !== st.voz.fase)) pintarSonando();
      else if (e && t) e.textContent = estadoLetra(t, letraDe(t));
    }
    const aj = $("#ajVoz"); if (aj) aj.innerHTML = textoAjusteVoz();
  };

  function hojaSincronizar(t) {
    const listo = vozListo(), bajando = st.voz.fase === "bajando";
    const f = firma(t), ocupado = st.voz.fase === "escuchando";
    hoja(`<div class="asa"></div><h3>Sincronizar la letra</h3>
      <div class="opcion-sync"><b>Que la app escuche tu voz</b><p>${listo
        ? "Project Sound escucha la canción en el teléfono y pone cada línea en el segundo en que la cantas. Tarda uno o dos minutos y puedes seguir usando el teléfono."
        : bajando ? `Estoy bajando el reconocedor: ${MB(st.voz.bajado)} de ${MB(st.voz.total)} MB. Cuando termine, la letra se sincroniza sola.`
        : "Necesito bajar una sola vez el reconocedor de voz, unos 640 MB. Conviene hacerlo con WiFi. Después funciona sin internet y tus canciones no salen del teléfono."}</p>
      ${listo ? `<button class="btn oro ancho" id="sVoz"${ocupado ? " disabled" : ""}>${escuchandoEsta(f) ? "Escuchando…" : "Escuchar la canción"}</button>`
        : bajando ? `<button class="btn linea ancho" id="sParar">Pausar la descarga</button>` : `<button class="btn oro ancho" id="sBajar">Bajar el reconocedor</button>`}</div>
      <div class="opcion-sync"><b>Marcar tocando</b><p>Tú tocas la letra cada vez que empieza una línea.</p><button class="btn linea ancho" id="sTocar">Marcar a mano</button></div>`);
    const v = $("#sVoz"); if (v) v.onclick = () => {
      delete mem.tiempos[f]; if (mem.vozFallo) delete mem.vozFallo[f]; guardar();
      N.vozEscuchar(f, t.uri); st.voz.fase = "escuchando"; st.voz.key = f; st.voz.avance = 0;
      cerrarHoja(); st.verLetra = true; pintarSonando(); toast("Escuchando la canción. Te aviso cuando esté.");
    };
    const b = $("#sBajar"); if (b) b.onclick = () => { N.vozBajar(); st.voz.fase = "bajando"; cerrarHoja(); toast("Bajando el reconocedor. Lo ves en las notificaciones."); pintarSonando(); };
    const pa = $("#sParar"); if (pa) pa.onclick = () => { N.vozDetener(); cerrarHoja(); toast("Descarga en pausa. Sigue desde donde quedó cuando la retomes."); };
    $("#sTocar").onclick = () => { cerrarHoja(); empezarSync(t); };
  }

  function textoAjusteVoz() {
    if (st.voz.fase === "bajando") return `<p>Bajando: ${MB(st.voz.bajado)} de ${MB(st.voz.total)} MB.</p><button class="enlace" id="ajParar">Pausar</button>`;
    if (vozListo()) return `<p>Listo en el teléfono. Tus letras se sincronizan solas la primera vez que las abres.</p><button class="enlace" id="ajBorrar">Borrar el reconocedor y liberar 640 MB</button>`;
    return `<p>Para que la letra siga tu voz, la app baja una sola vez unos 640 MB.</p><button class="enlace" id="ajBajar">Bajar el reconocedor</button>`;
  }
  function enlazarAjusteVoz() {
    const a = $("#ajVoz"); if (!a) return;
    a.onclick = (ev) => {
      const id = ev.target.id;
      if (id === "ajBajar") { N.vozBajar(); st.voz.fase = "bajando"; }
      else if (id === "ajParar") { N.vozDetener(); st.voz.fase = ""; }
      else if (id === "ajBorrar") { N.vozOlvidar(); st.voz.modelo = "falta"; toast("Reconocedor borrado. Tus letras ya sincronizadas siguen igual."); }
      else return;
      a.innerHTML = textoAjusteVoz();
    };
  }

  // ----- sincronizar tocando -----
  function empezarSync(t) {
    const f = firma(t);
    const n = lineasDe(letraDe(t)).length;
    if (!n) return;
    st.sync = { f, t: new Array(n).fill(null), i: 0 };
    N.saltar(0);
    if (!st.son.sonando) N.alternar();
    pintarSonando();
    toast("Toca la letra cada vez que empiece una línea");
  }
  function marcarSync() {
    const sy = st.sync;
    if (!sy || sy.i >= sy.t.length) return;
    sy.t[sy.i] = Math.max(0, (st.son.pos || 0) - 150);
    sy.i++;
    vibrar(10);
    pintarSync();
    if (sy.i >= sy.t.length) terminarSync(true);
  }
  function deshacerSync() {
    const sy = st.sync;
    if (!sy || !sy.i) return;
    sy.i--;
    sy.t[sy.i] = null;
    pintarSync();
  }
  function terminarSync(guardarlo) {
    const sy = st.sync;
    st.sync = null;
    if (guardarlo && sy && sy.i > 0) {
      mem.tiempos[sy.f] = { n: sy.t.length, t: sy.t };
      guardar();
      toast(sy.i >= sy.t.length ? "Letra sincronizada" : `Guardé ${plural(sy.i, "línea", "líneas")}; el resto se reparte sola`);
    }
    lineaAntes = -1;
    pintarSonando();
  }
  function pintarSync() {
    const sy = st.sync, box = $("#letraTxt");
    if (!sy || !box) return;
    const lineas = $$(".l-linea", box);
    lineas.forEach((l, k) => { l.classList.toggle("ya", k < sy.i); l.classList.toggle("ahora", k === sy.i); });
    const c = $("#syncCuenta"); if (c) c.textContent = `${sy.i} de ${sy.t.length}`;
    if (lineas[sy.i]) box.scrollTo({ top: Math.max(0, lineas[sy.i].offsetTop - box.clientHeight * 0.32), behavior: "smooth" });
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
      <div class="ajuste"><div class="e">Tu carpeta</div><p class="ruta">Música › Project Sound</p><p>En la app Archivos la encuentras como Music/Project Sound. Si copias ahí un MP3 a mano, también aparece en Mis canciones.</p></div>
      <div class="ajuste"><div class="e">Descartados</div><p>${nd ? plural(nd, "archivo que quitaste de la lista.", "archivos que quitaste de la lista.") : "No descartaste nada todavía."}</p>${nd ? `<button class="enlace" id="verD">Ver y recuperar</button>` : ""}</div>
      <div class="ajuste"><div class="e">Nombre de artista</div><p>Sale en todas tus canciones, en la notificación y en el widget.</p><div class="fila-artista"><input class="campo" id="aArtista" maxlength="60" value="${esc(mem.artista)}" placeholder="Tu nombre de artista" autocomplete="off"><button class="btn oro" id="aGuardar">Guardar</button></div></div>
      <div class="ajuste"><div class="e">Sincronizar letras</div><div id="ajVoz">${textoAjusteVoz()}</div><p class="chico">Reconocimiento de voz con Parakeet TDT de NVIDIA (CC-BY-4.0) y ONNX Runtime de Microsoft.</p></div>
      <div class="ajuste"><div class="e">Versión</div><p>Project Sound ${esc(v)}</p><button class="enlace" id="act">Buscar actualizaciones</button></div>`);
    const vd = $("#verD"); if (vd) vd.onclick = verDescartados;
    enlazarAjusteVoz();
    $("#aGuardar").onclick = () => {
      mem.artista = $("#aArtista").value.trim().slice(0, 60);
      guardar();
      aplicarCambios(st.pista || []); aplicarCambios(st.todos || []);
      try { const e = JSON.parse(N.estado() || "{}"); const t = e.key && (st.pista || []).find((x) => x.key === e.key); if (t) N.temaCambiado(t.key, t.titulo, t.artista); } catch (e) {}
      cerrarHoja(); pintar(); toast(mem.artista ? "Tus canciones ahora dicen " + mem.artista : "Cada canción muestra el artista del archivo");
    };
    $("#act").onclick = () => { st.buscandoAct = true; N.checkUpdate(); toast("Revisando…"); };
  }
  $("#btnAjustes").onclick = ajustes;

  window.__onUpdate = (txt) => {
    let r = {};
    try { r = JSON.parse(txt); } catch (e) {}
    const manual = st.buscandoAct; st.buscandoAct = false;
    if (r.estado === "apk") { st.apk = r.version || "nueva"; pintar(); if (manual) { cerrarHoja(); toast("Hay una versión nueva lista para instalar"); } }
    else if (manual) toast(r.estado === "error" ? "No pude revisar ahora. Prueba más tarde." : r.estado === "pantallas" ? "Project Sound se actualizó" : "Project Sound está al día");
  };

  // ---------- reproductor ----------
  function paraCola(t) { return { key: t.key, uri: t.uri, titulo: t.titulo, artista: t.artista, vol: t.vol, id: t.id, dur: t.dur }; }

  function tocar(lista, i, mezclar = false, prueba = false, ctx = "") {
    if (!lista.length) return;
    st.prueba = prueba;
    N.tocar(JSON.stringify(lista.map(paraCola)), i, 0, !!mezclar);
    vibrar(10);
    if (!prueba) { mem.ultima = { cola: lista.map(firma), firma: firma(lista[i]), pos: 0, mez: !!mezclar }; guardar(); }
    setTimeout(leerEstado, 150);
  }

  /** Vuelve a la última canción, en el punto donde quedó. */
  function continuar() {
    const u = mem.ultima;
    if (!u) return;
    const l = deFirmas(u.cola || []);
    let i = l.findIndex((t) => firma(t) === u.firma);
    if (i < 0) { const t = deFirmas([u.firma])[0]; if (!t) return; l.unshift(t); i = 0; }
    st.prueba = false;
    N.tocar(JSON.stringify(l.map(paraCola)), i, Math.max(0, (u.pos || 0) - 2000), !!u.mez);
    vibrar(10);
    setTimeout(leerEstado, 150);
  }

  function contar(e) {
    if (st.prueba || !e.activo || e.key === st.contada) return;
    const t = temaDe(e);
    if (!t.nombre) return;
    st.contada = e.key;
    const f = firma(t);
    mem.plays[f] = (mem.plays[f] || 0) + 1;
    mem.recientes = [f].concat(mem.recientes.filter((x) => x !== f)).slice(0, 30);
    if (mem.ultima) mem.ultima.firma = f;
    guardar();
  }

  function leerEstado() {
    let e = {};
    try { e = JSON.parse(N.estado()); } catch (x) {}
    const antes = st.son;
    st.son = e;
    if (e.activo) contar(e);
    if (e.activo && !st.prueba && mem.ultima) { mem.ultima.pos = e.pos || 0; guardarLuego(); }
    const cambio = antes.key !== e.key || antes.sonando !== e.sonando || antes.activo !== e.activo || antes.aleatorio !== e.aleatorio || antes.repetir !== e.repetir || (antes.dormir === 0) !== (e.dormir === 0);
    if (cambio) {
      if (st.tab !== "sumar") $$(".fila[data-key]").forEach((f) => {
        const on = e.activo && f.dataset.key === e.key;
        if (on || f.classList.contains("on")) {
          const t = (st.pista || []).find((x) => x.key === f.dataset.key);
          if (t) f.outerHTML = filaTema(t, f.dataset.ctx, +f.dataset.i, f.querySelector(".num") ? f.querySelector(".num").outerHTML : "", f.dataset.ctx === "top" ? plural(mem.plays[firma(t)] || 0, "vez", "veces") : f.dataset.ctx === "busq" && f.querySelector(".s") && f.querySelector(".s").textContent.includes("en la letra") ? "en la letra" : "");
        }
      });
      if (st.tab === "sumar") $$(".cand").forEach((f) => {
        const t = (st.todos || []).find((x) => x.key === f.dataset.key);
        if (t) f.outerHTML = filaCand(t);
      });
      if (antes.activo !== e.activo && st.tab === "inicio") pintar();
      $("#app").classList.toggle("con-mini", miniVisible());
      pintarMini();
      if (st.abierto) pintarSonando();
    } else tic();
  }
  window.__onSonando = leerEstado;

  function temaDe(e) {
    return (st.pista || []).find((x) => x.key === e.key) || (st.todos || []).find((x) => x.key === e.key) || { titulo: e.titulo, artista: e.artista, vol: e.vol, id: e.id };
  }

  const ultimaTema = () => mem.ultima && st.pista ? deFirmas([mem.ultima.firma])[0] : null;
  const miniVisible = () => st.permiso && (st.son.activo || !!ultimaTema());

  function pintarMini() {
    const m = $("#mini");
    const e = st.son;
    if (!miniVisible()) { m.hidden = true; return; }
    m.hidden = false;
    if (!e.activo) {
      const u = ultimaTema();
      m.innerHTML = `${arte(u)}<div class="info"><div class="t">${esc(u.titulo)}</div><div class="s">Seguir escuchando · ${dur(mem.ultima.pos)}</div></div>
        <button class="b p" id="mAlt" aria-label="Reproducir">${IC.play}</button><i class="linea-t" style="width:${u.dur ? Math.min(100, mem.ultima.pos / u.dur * 100) : 0}%"></i>`;
      $("#mAlt").onclick = (x) => { x.stopPropagation(); continuar(); };
      m.onclick = continuar;
      return;
    }
    const t = temaDe(e);
    m.innerHTML = `${arte(t)}<div class="info"><div class="t">${esc(t.titulo || e.titulo)}</div><div class="s">${esc((t.artista != null ? t.artista : e.artista) || "Tu música")}</div></div>
      ${t.nombre && !st.prueba ? `<button class="b cora-m${meGusta(t) ? " on" : ""}" id="mGusta" aria-label="Me gusta">${IC.cora}</button>` : ""}
      <button class="b p" id="mAlt" aria-label="${e.sonando ? "Pausa" : "Reproducir"}">${e.sonando ? IC.pausa : IC.play}</button><i class="linea-t" id="mLinea"></i>`;
    $("#mAlt").onclick = (x) => { x.stopPropagation(); N.alternar(); vibrar(8); };
    const mg = $("#mGusta");
    if (mg) mg.onclick = (x) => { x.stopPropagation(); alternarGusta(t); mg.classList.toggle("on", meGusta(t)); };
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
    if (st.sync) terminarSync(true);
    st.abierto = false;
    const s = $("#sonando");
    s.classList.remove("on");
    setTimeout(() => { if (!st.abierto) s.hidden = true; }, 330);
  }

  function textoDormir(d) {
    if (d === -1) return "Al terminar";
    if (d > 0) return `${Math.max(1, Math.ceil(d / 60000))} min`;
    return "Dormir";
  }

  let arrastrando = false;
  function pintarSonando() {
    const e = st.son;
    const s = $("#sonando");
    if (!e.activo) { cerrarSonando(); return; }
    const t = temaDe(e);
    if (st.sync && (!t.nombre || st.sync.f !== firma(t))) {
      const sy = st.sync; st.sync = null;
      if (sy.i > 0) { mem.tiempos[sy.f] = { n: sy.t.length, t: sy.t }; guardar(); }
    }
    const gusta = meGusta(t);
    const src = urlPortada(t);
    const letra = letraDe(t);
    if (!letra) st.verLetra = false;
    s.classList.toggle("pausa", !e.sonando);
    s.innerHTML = `<div class="fondo" id="fondo"></div><div class="fondo-c"></div>
      <div class="cab"><button class="icono" id="bajar" aria-label="Cerrar">${IC.abajo}</button>
        <div class="centro">Reproduciendo<span>${st.prueba ? "Escuchando antes de sumar" : `De tu biblioteca · ${e.lugar} de ${e.total}`}</span></div>
        <button class="icono" id="comp" aria-label="Opciones">${IC.puntos.replace("<svg", '<svg style="fill:currentColor;stroke:none"')}</button></div>
      ${st.verLetra ? `<div class="letra${st.sync ? " sincronizando" : ""}">${st.sync
        ? `<div class="letra-cab"><b>Sincronizando · <span id="syncCuenta">${st.sync.i} de ${st.sync.t.length}</span></b><span><button class="enlace" id="sDesh">Deshacer</button><button class="enlace" id="sListo" style="margin-left:14px">Listo</button></span></div>`
        : `<div class="letra-cab"><b id="lEstado">${estadoLetra(t, letra)}</b><span><button class="enlace" id="lSync">Sincronizar</button><button class="enlace" id="lEditar" style="margin-left:14px">Editar</button></span></div>`}
        <div class="letra-txt" id="letraTxt">${htmlLetra(letra)}</div>${st.sync ? `<button class="btn play ancho" id="sMarcar">Marcar línea</button>` : ""}</div>` : `<div class="portada">${arte(t)}</div>`}
      <div class="titulo-son"><div><h2>${esc(t.titulo || e.titulo)}</h2><div class="art">${esc((t.artista != null ? t.artista : e.artista) || "Tu música")}</div></div>
        ${t.nombre && !st.prueba ? `<button class="corazon${gusta ? " on" : ""}" id="bGusta" aria-label="Me gusta">${IC.cora}</button>` : ""}</div>
      <div class="avance"><input type="range" id="barra" min="0" max="${Math.max(1, e.dur)}" value="${e.pos || 0}" step="250" aria-label="Avance"></div>
      <div class="tiempos"><span id="tPos">${dur(e.pos)}</span><span id="tDur">${dur(e.dur)}</span></div>
      <div class="mandos">
        <button class="chico${e.aleatorio ? " on" : ""}" id="bMez" aria-label="Aleatorio">${IC.mezcla}</button>
        <button id="bAnt" aria-label="Anterior">${IC.ant}</button>
        <button class="grande" id="bAlt" aria-label="${e.sonando ? "Pausa" : "Reproducir"}">${e.cargando && e.sonando ? `<span class="girando"></span>` : e.sonando ? IC.pausa : IC.play}</button>
        <button id="bSig" aria-label="Siguiente">${IC.sig}</button>
        <button class="chico${e.repetir ? " on" : ""}" id="bRep" aria-label="Repetir">${IC.repetir}${e.repetir === 2 ? `<span class="uno">1</span>` : ""}</button>
      </div>
      <div class="pie-son">
        ${t.nombre && !st.prueba ? `<button class="pildora${st.verLetra ? " on" : ""}" id="bLetra">${IC.comillas}Letra</button>` : ""}
        <button class="pildora chica${e.dormir ? " on" : ""}" id="bDormir" aria-label="Temporizador">${IC.luna}<span id="tDormir">${e.dormir ? textoDormir(e.dormir) : ""}</span></button>
        <button class="pildora chica" id="bCola" aria-label="A continuación">${IC.cola}</button>
      </div>
`;
    if (src) {
      const img = new Image();
      img.onload = () => { const f = $("#fondo"); if (f) f.style.backgroundImage = `url("${src}")`; };
      img.src = src;
    } else {
      const [a, b] = tono(t.titulo || "x");
      $("#fondo").style.background = `radial-gradient(60% 50% at 50% 35%, hsl(${a} 60% 35%), transparent), hsl(${b} 50% 10%)`;
    }
    $("#bajar").onclick = cerrarSonando;
    $("#comp").onclick = () => { if (t.nombre && !st.prueba) menuTema(e.key, ""); else if (e.uri) N.compartir(e.uri, e.titulo); };
    const bg = $("#bGusta");
    if (bg) bg.onclick = () => { alternarGusta(t); bg.classList.toggle("on", meGusta(t)); };
    $("#bAlt").onclick = () => { N.alternar(); vibrar(10); };
    $("#bSig").onclick = () => { N.siguiente(); vibrar(8); };
    $("#bAnt").onclick = () => { N.anterior(); vibrar(8); };
    $("#bMez").onclick = () => { N.aleatorio(!e.aleatorio); vibrar(8); toast(!e.aleatorio ? "Aleatorio activado" : "En orden"); if (mem.ultima) mem.ultima.mez = !e.aleatorio; };
    $("#bRep").onclick = () => { const r = ((e.repetir || 0) + 1) % 3; N.repetir(r); vibrar(8); toast(["Sin repetir", "Repetir todas", "Repetir esta canción"][r]); };
    $("#bDormir").onclick = hojaDormir;
    const bl = $("#bLetra");
    if (bl) bl.onclick = () => { if (!letra) { editarLetra(t); return; } st.verLetra = !st.verLetra; pintarSonando(); };
    const le = $("#lEditar"); if (le) le.onclick = () => editarLetra(t);
    const ls = $("#lSync"); if (ls) ls.onclick = () => hojaSincronizar(t);
    if (st.verLetra && letra && !st.sync) vozAuto(t, letra);
    const sm = $("#sMarcar"); if (sm) sm.onclick = marcarSync;
    const sd = $("#sDesh"); if (sd) sd.onclick = deshacerSync;
    const sl = $("#sListo"); if (sl) sl.onclick = () => terminarSync(true);
    const lt = $("#letraTxt");
    if (lt) {
      if (st.sync) { lt.onclick = marcarSync; setTimeout(pintarSync, 60); }
      else {
        const toco = () => { letraTocada = Date.now(); };
        lt.addEventListener("touchstart", toco, { passive: true }); lt.addEventListener("wheel", toco, { passive: true });
        letraTocada = 0; lineaAntes = -1; setTimeout(() => seguirLetra(true), 60);
        // con la letra sincronizada, tocar una línea lleva la canción a ese momento
        const tiempos = tiemposDe(firma(t), letra);
        if (tiempos) lt.onclick = (ev) => { const l = ev.target.closest(".l-linea"); if (!l) return; N.saltar(tiempos[+l.dataset.n] || 0); letraTocada = 0; setTimeout(leerEstado, 120); };
      }
    }
    $("#bCola").onclick = verCola;
    const b = $("#barra");
    const pintarBarra = () => b.style.setProperty("--p", (b.value / b.max) * 100 + "%");
    pintarBarra();
    b.oninput = () => { arrastrando = true; $("#tPos").textContent = dur(+b.value); pintarBarra(); };
    b.onchange = () => { N.saltar(+b.value); arrastrando = false; setTimeout(leerEstado, 120); };
  }

  function verCola() {
    const e = st.son;
    let prox = [];
    try { prox = JSON.parse(N.proximas()); } catch (x) {}
    const t = temaDe(e);
    const fila = (x, cls = "") => `<button class="cola-fila ${cls}" data-k="${esc(x.key)}">${arte(x)}<div class="info"><div class="t">${esc(x.titulo)}</div><div class="s">${esc(x.artista || "Tu música")} · ${dur(x.dur)}</div></div></button>`;
    hoja(`<div class="asa"></div><h3>A continuación</h3>
      <div class="etiq">Sonando ahora</div>${fila(Object.assign({}, t, { key: e.key, titulo: e.titulo, artista: e.artista, dur: e.dur }), "ahora")}
      <div class="etiq">${prox.length ? `Después ${e.aleatorio ? "· en aleatorio" : ""}` : "No hay más en la cola"}</div>
      <div id="prox">${prox.map((x) => fila(x)).join("")}</div>
      <p class="sub" style="margin-top:14px">Para sumar una canción aquí, toca sus tres puntos y elige Reproducir a continuación.</p>`);
    $("#prox").onclick = (ev) => {
      const b = ev.target.closest("[data-k]");
      if (!b) return;
      N.irA(b.dataset.k);
      cerrarHoja();
      vibrar(8);
    };
  }

  function hojaDormir() {
    const d = st.son.dormir || 0;
    const ops = [[15, "15 min"], [30, "30 min"], [45, "45 min"], [60, "1 hora"], [90, "1 h 30"], [-1, "Al terminar"]];
    hoja(`<div class="asa"></div><h3>Temporizador para dormir</h3>
      <p class="sub">${d ? (d === -1 ? "La música se pausa al terminar esta canción." : `La música se pausa en ${textoDormir(d)}.`) : "La música se pausa sola cuando pase el tiempo."}</p>
      <div class="tiempos-d">${ops.map(([m, n]) => `<button data-m="${m}">${n}</button>`).join("")}</div>
      ${d ? `<div class="botonera"><button class="btn linea ancho" id="apagar">Apagar el temporizador</button></div>` : ""}`);
    $$(".tiempos-d button").forEach((b) => b.onclick = () => {
      const m = +b.dataset.m;
      N.temporizador(m > 0 ? m * 60000 : -1);
      cerrarHoja();
      toast(m > 0 ? `Se pausa en ${b.textContent}` : "Se pausa al terminar esta canción");
      setTimeout(leerEstado, 150);
    });
    const ap = $("#apagar");
    if (ap) ap.onclick = () => { N.temporizador(0); cerrarHoja(); toast("Temporizador apagado"); setTimeout(leerEstado, 150); };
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
      const tdo = $("#tDormir"); if (tdo) tdo.textContent = e.dormir ? textoDormir(e.dormir) : "";
      if (st.verLetra) seguirLetra();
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
  $$(".tab").forEach((b) => b.onclick = () => { if (b.dataset.tab === st.tab && st.lista) st.lista = null; ir(b.dataset.tab); });

  window.__back = () => {
    if ($("#sheet").classList.contains("on")) { cerrarHoja(); return true; }
    if (st.abierto) { cerrarSonando(); return true; }
    if (st.lista) { const vino = st.lista === "recien"; st.lista = null; vino ? ir("inicio") : pintar(); return true; }
    if (st.tab !== "inicio") { ir("inicio"); return true; }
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
    if (a === "continuar") irAContinuar();
    try { const p = N.pendingApk(); if (p && p !== st.apk) { st.apk = p; pintar(); } } catch (e) {}
  };

  // ---------- arranque ----------
  pintar();
  pedirListas(true);
  leerEstado();
  try { N.webReady(); } catch (e) {}
  try { const a = N.irPantalla(); if (a === "sonando") setTimeout(abrirSonando, 300); if (a === "continuar") irAContinuar(); } catch (e) {}

  /** Desde el widget: seguir con la última canción en cuanto esté lista la biblioteca. */
  function irAContinuar() {
    let n = 0;
    const t = setInterval(() => {
      if (st.son.activo || ++n > 40) { clearInterval(t); return; }
      if (st.pista) { clearInterval(t); if (ultimaTema()) continuar(); }
    }, 150);
  }

  // ---------------- Simulación para ver las pantallas en el navegador ----------------
  function simulacion() {
    const m = (min, s) => (min * 60 + s) * 1000;
    const ahora = Date.now(), dia = 86400000;
    let id = 100;
    const t = (titulo, carpeta, d, dias, nombre, artista = "Jota") => ({
      key: "external_primary:" + (++id), vol: "external_primary", id, uri: "content://media/external_primary/audio/media/" + id,
      nombre: nombre || titulo + ".mp3", titulo, artista, album: "", dur: d, size: Math.round(d / 1000 * 40000), carpeta, fecha: ahora - dias * dia, enPista: carpeta === "Music/Project Sound/",
    });
    let todos = [
      t("Dos banderas", "Music/Project Sound/", m(3, 42), 9),
      t("Bendición", "Music/Project Sound/", m(3, 18), 7),
      t("La silla vacía", "Music/Project Sound/", m(4, 5), 6),
      t("Media alegría", "Music/Project Sound/", m(2, 56), 4),
      t("Fuego lento", "Download/", m(3, 31), 1, "Fuego lento.mp3"),
      t("Todo bien", "Download/", m(3, 2), 1, "Todo bien (v2).mp3"),
      t("Escribiendo", "Download/", m(3, 47), 0, "Escribiendo.mp3"),
      t("Nota de voz 014", "Recordings/", m(0, 42), 2, "Nota de voz 014.mp3", ""),
      t("Grabación 2026-12-29", "Recordings/Voice Recorder/", m(1, 38), 3, "Grabacion_20261229.mp3", ""),
    ];
    let son = null, timer = null;
    const voz = { modelo: "falta", fase: "", bajado: 0, total: 0, avance: 0, key: "" }, palabrasSim = {};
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
          const copias = p.temas.map((x) => { const o = todos.find((y) => y.key === x.key); return Object.assign({}, o, { key: "external_primary:" + (++id), id, carpeta: "Music/Project Sound/", enPista: true, fecha: Date.now() }); });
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
        son = { cola, orden: cola.map((_, k) => k), paso: i, pos: pos || 0, sonando: true, aleatorio: !!mez, repetir: 0, dormir: 0 };
        correr(); avisar();
      },
      alternar: () => { if (son) { son.sonando = !son.sonando; correr(); avisar(); } },
      siguiente: () => { if (son) { son.paso = (son.paso + 1) % son.orden.length; son.pos = 0; son.sonando = true; correr(); avisar(); } },
      anterior: () => { if (son) { if (son.pos > 3500) son.pos = 0; else son.paso = (son.paso - 1 + son.orden.length) % son.orden.length; son.pos = 0; avisar(); } },
      saltar: (ms) => { if (son) son.pos = ms; },
      aleatorio: (on) => { if (son) { son.aleatorio = on; avisar(); } },
      repetir: (r) => { if (son) { son.repetir = r; avisar(); } },
      irA: (k) => { if (son) { const p = son.orden.findIndex((x) => son.cola[x].key === k); if (p >= 0) { son.paso = p; son.pos = 0; son.sonando = true; correr(); avisar(); } } },
      proximas: () => JSON.stringify(son ? son.orden.slice(son.paso + 1).map((x) => son.cola[x]) : []),
      encolar: (json, despues) => {
        const t = JSON.parse(json);
        if (!son) { S.tocar(JSON.stringify([t]), 0, 0, false); return; }
        let idx = son.cola.findIndex((x) => x.key === t.key);
        if (idx < 0) { son.cola.push(t); idx = son.cola.length - 1; }
        const q = son.orden.indexOf(idx); if (q >= 0) { if (q === son.paso) return; son.orden.splice(q, 1); if (q < son.paso) son.paso--; }
        if (despues) son.orden.splice(son.paso + 1, 0, idx); else son.orden.push(idx);
        avisar();
      },
      temporizador: (ms) => { if (son) { son.dormir = ms; avisar(); } },
      detener: () => { son = null; avisar(); },
      estado: () => {
        if (!son) return JSON.stringify({ activo: false });
        const c = son.cola[son.orden[son.paso]];
        return JSON.stringify({ activo: true, key: c.key, titulo: c.titulo, artista: c.artista, vol: c.vol, id: c.id, uri: c.uri, pos: son.pos, dur: c.dur, sonando: son.sonando, cargando: false, aleatorio: son.aleatorio, repetir: son.repetir, lugar: son.paso + 1, total: son.orden.length, dormir: son.dormir > 0 ? Math.max(1, son.dormir) : son.dormir });
      },
      letraMp3: (u) => /\/10[35]$/.test(u) ? "[Verso 1]\nEsta letra viene dentro del MP3\ncomo la guarda Suno al descargar\n\n[Coro]\nY se lee sola mientras suena\nlínea por línea hasta el final" : "",
      vozEstado: () => JSON.stringify(voz),
      vozBajar: () => { voz.fase = "bajando"; voz.total = 671658101; voz.bajado = 0; const k = setInterval(() => { voz.bajado += 90e6; if (voz.bajado >= voz.total) { clearInterval(k); voz.bajado = voz.total; voz.fase = ""; voz.modelo = "listo"; call("__onVoz", JSON.stringify(Object.assign({ tipo: "modelo" }, voz))); } else call("__onVoz", JSON.stringify(Object.assign({ tipo: "estado" }, voz))); }, 400); },
      vozDetener: () => { voz.fase = ""; },
      vozOlvidar: () => { voz.modelo = "falta"; },
      vozEscuchar: (key, uri) => {
        voz.fase = "escuchando"; voz.key = key; voz.avance = 0;
        const k = setInterval(() => {
          voz.avance += 0.25;
          if (voz.avance >= 1) {
            clearInterval(k); voz.fase = "";
            const t = todos.find((x) => x.uri === uri);
            const txt = (t && /\/10[35]$/.test(uri)) ? S.letraMp3(uri) : (localStorage.getItem("pista.v1") || "");
            let letra = "";
            try { const m = JSON.parse(localStorage.getItem("pista.v1") || "{}"); letra = (m.letras || {})[key] || S.letraMp3(uri); } catch (e) { letra = S.letraMp3(uri); }
            let seg = 3; palabrasSim[key] = [];
            for (const l of letra.split("\n")) { const s2 = l.replace(/^\[[^\]]*\]\s*/, "").trim(); if (!s2 || /^\[.*\]$/.test(l.trim())) continue; for (const w of s2.split(/\s+/)) { palabrasSim[key].push([seg, w]); seg += 0.35; } seg += 0.8; }
            call("__onVoz", JSON.stringify(Object.assign({ tipo: "palabras" }, voz)));
          } else call("__onVoz", JSON.stringify(Object.assign({ tipo: "estado" }, voz)));
        }, 500);
      },
      vozPalabras: (key) => palabrasSim[key] ? JSON.stringify(palabrasSim[key]) : "",
      guardarPortada: () => true, quitarPortada: () => {}, temaCambiado: () => {},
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
