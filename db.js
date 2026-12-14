// Capa de datos: Supabase (PostgreSQL relacional). La clave publicable es pública; la seguridad la impone RLS.
const sb = supabase.createClient('https://foriatulvgbvpkvkgwaf.supabase.co', 'sb_publishable_rehZjzSo4YSuXW9bnQFzXg_R63OPUa-', { auth: { persistSession: false } });
const PK = { colaboradores:['nombre'], productos:['id'], producto_sede:['producto_id','sede'], objetivos_produccion:['producto_id','sede','dia'],
  cierres_caja:['sede','fecha'], gastos:['sede','fecha','posicion'], consumos_internos:['sede','fecha','posicion'], arqueo_caja:['sede','fecha','denominacion'], tickets_cierre:['sede','fecha'],
  kardex:['sede','fecha'], kardex_items:['sede','fecha','posicion'], mermas:['id'], reclamos:['id'], mermas_taller:['id'], planes_produccion:['titulo'], configuracion:['clave'] };
const SEDES = [['abtao','Abtao'],['portales','Portales']], DIAS = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
const CAMPOS = { responsable:'responsable', turno:'turno', total_ventas:'totalVentas', garantias:'garantias', yape:'yape', pos1:'pos1', caja_inicial:'cajaInicial', observaciones:'observaciones', estado:'status', guardado_en:'savedAt' };
let snap = null, cola = Promise.resolve(), idsBD = new Set();
const n = v => v === null || v === undefined || v === '' ? null : Number(v);

function filas(db) {
  const r = Object.fromEntries(Object.keys(PK).map(t => [t, []]));
  db.collaborators.forEach((nombre, orden) => r.colaboradores.push({ nombre, orden }));
  db.taller.products.forEach((p, orden) => {
    r.productos.push({ id:p.id, nombre:p.name, unidad:p.unit, porciones_por_molde:n(p.portionsPerMold) || 1, categoria:p.category, orden });
    SEDES.forEach(([sede, S]) => {
      r.producto_sede.push({ producto_id:p.id, sede, stock:n(p['stock'+S]), minimo:n(p['min'+S]), manual:n(p['manual'+S]), obj_base:n(p['obj'+S]), obj_finde:n(p['obj'+S+'Wknd']) });
      DIAS.forEach((d, dia) => r.objetivos_produccion.push({ producto_id:p.id, sede, dia, cantidad:n(p['obj'+S+d]) }));
    });
  });
  SEDES.forEach(([sede]) => {
    Object.entries(db.closings[sede] || {}).forEach(([fecha, c]) => {
      const k = { sede, fecha };
      r.cierres_caja.push({ ...k, ...Object.fromEntries(Object.entries(CAMPOS).map(([col, f]) => [col, c[f] ?? null])) });
      (c.gastos || []).forEach((g, posicion) => r.gastos.push({ ...k, posicion, descripcion:g.descripcion, monto:n(g.monto) || 0 }));
      (c.consumosInternos || []).forEach((g, posicion) => r.consumos_internos.push({ ...k, posicion, colaborador:g.colaborador, detalle:g.detalle, monto:n(g.monto) || 0 }));
      Object.entries(c.arqueoCounts || {}).forEach(([d, q]) => r.arqueo_caja.push({ ...k, denominacion:Number(d), cantidad:n(q) || 0 }));
      const t = c.ticketCierre;
      if (t) r.tickets_cierre.push({ ...k, numero_liquidacion:t.numeroLiquidacion ?? null, archivo:t.fileName ?? null, total_sistema:n(t.totalVentasSistema), detalle:t });
    });
    Object.entries(db.kardex[sede] || {}).forEach(([fecha, x]) => {
      r.kardex.push({ sede, fecha, archivo:x.fileName, subido_en:x.uploadedAt, negativos:n(x.negativeCount) });
      (x.items || []).forEach((i, posicion) => r.kardex_items.push({ sede, fecha, posicion, producto:i.producto, stock:n(i.stock), unidad:i.unidad }));
    });
  });
  const base = m => ({ id:String(m.id), fecha:m.date, producto:m.producto, detalle:m });
  db.mermas.forEach(m => r.mermas.push({ ...base(m), sede:m.branch, cantidad:n(m.cantidad), unidad:m.unidad, costo_total:n(m.costoTotal), motivo:m.motivo, responsable:m.responsable }));
  db.reclamos.forEach(m => r.reclamos.push({ ...base(m), sede:m.branch, cliente:m.cliente, contacto:m.contacto, solucion:m.solucion, monto_compensacion:n(m.montoCompensacion), estado:m.estado }));
  db.taller.mermasTaller.forEach(m => r.mermas_taller.push({ ...base(m), etapa:m.etapa, cantidad:n(m.cantidad), unidad:m.unidad, costo_estimado:n(m.costoEstimado), motivo:m.motivo, responsable:m.responsable }));
  Object.entries(db.taller.savedSheets).forEach(([titulo, s]) => r.planes_produccion.push({ titulo, fecha_kardex:s.kardexDate || null, fecha_produccion:s.productionDate, dia:s.dayName, productos:s.products }));
  r.configuracion.push({ clave:'appsScriptUrl', valor:db.taller.appsScriptUrl || '' });
  return r;
}
const indexar = r => Object.fromEntries(Object.entries(r).map(([t, l]) => [t, new Map(l.map(f => [JSON.stringify(PK[t].map(k => f[k])), JSON.stringify(f)]))]));

async function leer(t) {
  const todo = [];
  for (let i = 0; ; i += 1000) {
    let q = sb.from(t).select('*'); PK[t].forEach(k => q = q.order(k));
    const { data, error } = await q.range(i, i + 999);
    if (error) throw error;
    todo.push(...data); if (data.length < 1000) return todo;
  }
}

async function cargar() {
  const nombres = Object.keys(PK), res = await Promise.all(nombres.map(leer));
  const r = Object.fromEntries(nombres.map((t, i) => [t, res[i]]));
  const db = { credentials:appState.db.credentials, collaborators:r.colaboradores.sort((a, b) => a.orden - b.orden).map(x => x.nombre),
    closings:{ abtao:{}, portales:{} }, kardex:{ abtao:{}, portales:{} }, mermas:[], reclamos:[],
    taller:{ products:[], savedSheets:{}, appsScriptUrl:r.configuracion.find(c => c.clave === 'appsScriptUrl')?.valor || '', mermasTaller:[] } };
  idsBD = new Set(r.productos.map(p => p.id));
  db.taller.products = r.productos.sort((a, b) => a.orden - b.orden).map(p => {
    const o = { id:p.id, name:p.nombre, unit:p.unidad, portionsPerMold:p.porciones_por_molde, category:p.categoria };
    SEDES.forEach(([sede, S]) => {
      const x = r.producto_sede.find(y => y.producto_id === p.id && y.sede === sede) || {};
      Object.assign(o, { ['stock'+S]:x.stock ?? 0, ['min'+S]:x.minimo ?? 0, ['manual'+S]:x.manual ?? null, ['obj'+S]:x.obj_base ?? 0, ['obj'+S+'Wknd']:x.obj_finde ?? 0 });
      r.objetivos_produccion.filter(y => y.producto_id === p.id && y.sede === sede).forEach(y => o['obj'+S+DIAS[y.dia]] = y.cantidad);
    });
    return ensureProductDayProfiles(o);
  });
  const hijos = (t, c) => r[t].filter(x => x.sede === c.sede && x.fecha === c.fecha);
  r.cierres_caja.forEach(c => {
    db.closings[c.sede][c.fecha] = { id:c.sede + '_' + c.fecha, branch:c.sede, date:c.fecha,
      ...Object.fromEntries(Object.entries(CAMPOS).map(([col, f]) => [f, c[col]])),
      gastos:hijos('gastos', c).map(g => ({ id:uid(), descripcion:g.descripcion, monto:g.monto })),
      consumosInternos:hijos('consumos_internos', c).map(g => ({ id:uid(), colaborador:g.colaborador, detalle:g.detalle, monto:g.monto })),
      arqueoCounts:Object.fromEntries(hijos('arqueo_caja', c).map(a => [a.denominacion.toFixed(2), a.cantidad])),
      ticketCierre:hijos('tickets_cierre', c)[0]?.detalle || null };
  });
  r.kardex.forEach(k => db.kardex[k.sede][k.fecha] = { fileName:k.archivo, branch:k.sede, date:k.fecha, uploadedAt:k.subido_en, negativeCount:k.negativos,
    items:hijos('kardex_items', k).map(i => ({ producto:i.producto, stock:i.stock, unidad:i.unidad })) });
  const recientes = l => l.map(x => x.detalle).sort((a, b) => b.date.localeCompare(a.date));
  db.mermas = recientes(r.mermas); db.reclamos = recientes(r.reclamos); db.taller.mermasTaller = recientes(r.mermas_taller);
  r.planes_produccion.forEach(p => db.taller.savedSheets[p.titulo] = { kardexDate:p.fecha_kardex, productionDate:p.fecha_produccion, dayName:p.dia, products:p.productos });
  snap = indexar(filas(db));
  // Base vacía: se usa el catálogo oficial y el primer guardado del jefe lo inserta.
  if (!db.collaborators.length) db.collaborators = [...DEFAULT_COLLABORATORS];
  if (!db.taller.products.length) db.taller.products = JSON.parse(JSON.stringify(DEFAULT_TALLER_CATALOG)).map(ensureProductDayProfiles);
  appState.db = db;
}

async function sincronizar() {
  const rol = appState.currentRole;
  if (!snap || !rol) return;
  const ahora = indexar(filas(appState.db)), cajero = rol === 'abtao' || rol === 'portales';
  const permitido = (t, f) => {
    if (t === 'cierres_caja' && f.borrar) return rol === 'admin';
    if (!cajero) return true;
    if (t === 'colaboradores') return true;
    if (['producto_sede','objetivos_produccion'].includes(t)) return f.sede === rol && idsBD.has(f.producto_id);
    if (['mermas','reclamos'].includes(t)) return f.borrar || f.sede === rol;
    return f.sede === rol;
  };
  const ups = [], dels = [];
  for (const t of Object.keys(PK)) {
    const up = [...ahora[t]].filter(([k, v]) => snap[t].get(k) !== v).map(([, v]) => JSON.parse(v)).filter(f => permitido(t, f));
    const del = [...snap[t].keys()].filter(k => !ahora[t].has(k)).map(k => Object.fromEntries(JSON.parse(k).map((v, i) => [PK[t][i], v])))
      .filter(f => permitido(t, { ...f, borrar:true }));
    if (up.length) ups.push({ t, up });
    if (del.length) dels.unshift({ t, del });
  }
  if (!ups.length && !dels.length) return;
  const { error } = await sb.rpc('aplicar_cambios', { ops:[...dels, ...ups] });
  if (error) throw error;
  snap = ahora;
  ups.find(o => o.t === 'productos')?.up.forEach(p => idsBD.add(p.id));
}

window.saveDB = () => cola = cola.then(sincronizar).catch(async e => {
  console.error(e); showToast('NO se guardó en la base de datos: ' + e.message, 'error');
  await cargar().catch(() => {}); appState.drafts = { abtao:null, portales:null }; renderApp();
});

const activarOriginal = activateRoleSession;
window.handleUnifiedLogin = async ev => {
  ev.preventDefault();
  const rol = document.getElementById('login-role-select')?.value || appState.selectedLoginRole;
  const password = document.getElementById('login-pin-input').value.trim();
  const { error } = await sb.auth.signInWithPassword({ email:rol + '@spatula.app', password });
  if (error) return showToast('Usuario o contraseña incorrectos.', 'error');
  try { await cargar(); } catch (e) { return showToast('No se pudo leer la base de datos: ' + e.message, 'error'); }
  activarOriginal(rol);
  if (rol === 'admin') saveDB();
  botonEditar();
};
window.quickLoginRole = rol => { appState.selectedLoginRole = rol; const s = document.getElementById('login-role-select'); if (s) s.value = rol; document.getElementById('login-pin-input')?.focus(); };
window.showDemoCredentials = () => showToast('Solicita tu contraseña al administrador.', 'info');
window.loadSampleDemoData = () => showToast('Los datos de prueba están desactivados con base de datos real.', 'info');
const salirOriginal = logoutUser;
window.logoutUser = async () => { await cola; await sb.auth.signOut(); snap = null; document.getElementById('btn-editar')?.remove(); salirOriginal(); };

window.updateRolePin = async (rol, clave) => {
  if (clave.trim().length < 8) return showToast('La contraseña debe tener al menos 8 caracteres.', 'error');
  const { error } = await sb.rpc('cambiar_clave', { p_rol:rol, p_clave:clave.trim() });
  showToast(error ? error.message : 'Contraseña actualizada.', error ? 'error' : 'success');
};

// Confirmación antes de eliminar
['removeGastoRow','removeConsumoRow','removeTicketCierre','deleteMermaRecord','deleteReclamoRecord','deleteTallerMermaRecord','deleteTallerProduct','removeCollaborator','deleteCollaboratorFromModal'].forEach(nombre => {
  const f = window[nombre];
  if (f && !f.toString().includes('confirm(')) window[nombre] = (...a) => { if (confirm('¿Eliminar este registro?')) f(...a); };
});

// Editor para modificar o eliminar mermas y reclamos
const LISTAS = { mermas:['Mermas de sede', ['date','producto','cantidad','costoTotal','motivo']], reclamos:['Reclamos', ['date','cliente','producto','solucion','montoCompensacion']], mermasTaller:['Mermas de taller', ['date','producto','cantidad','costoEstimado','motivo']] };
const lista = k => k === 'mermasTaller' ? appState.db.taller.mermasTaller : appState.db[k];
function abrirEditor() {
  const rol = appState.currentRole, cajero = rol === 'abtao' || rol === 'portales';
  const claves = rol === 'taller' ? ['mermasTaller'] : cajero ? ['mermas','reclamos'] : Object.keys(LISTAS);
  openModal(`<div class="p-4 space-y-3 max-h-[80vh] overflow-auto text-xs"><div class="flex justify-between"><b>Modificar / eliminar registros</b><button onclick="closeModal();renderApp()">✕ Cerrar</button></div>` +
    claves.map(k => `<h4 class="font-bold">${LISTAS[k][0]}</h4>` + (lista(k).map((m, i) => `<div class="flex flex-wrap gap-1 border-b pb-2">` +
      LISTAS[k][1].map(c => `<input class="border rounded p-1" title="${c}" type="${c === 'date' ? 'date' : typeof m[c] === 'number' ? 'number' : 'text'}" value="${escapeHTML(String(m[c] ?? ''))}" onchange="editarRegistro('${k}',${i},'${c}',this.value)">`).join('') +
      `<button class="text-rose-700 font-bold" onclick="borrarRegistro('${k}',${i})">Eliminar</button></div>`).join('') || '<p>Sin registros.</p>')).join('') + (rol === 'admin' ? htmlCierres() : '') + '</div>');
}
window.editarRegistro = (k, i, c, v) => {
  const m = lista(k)[i], numerico = typeof m[c] === 'number';
  if (v === '' || (numerico && !(Number(v) >= 0))) { showToast('Valor no válido.', 'error'); return abrirEditor(); }
  m[c] = numerico ? Number(v) : v; saveDB();
};
window.borrarRegistro = (k, i) => { if (confirm('¿Eliminar este registro?')) { lista(k).splice(i, 1); saveDB(); abrirEditor(); } };
const htmlCierres = () => '<h4 class="font-bold">Cierres de caja</h4>' + (SEDES.flatMap(([s, S]) => Object.keys(appState.db.closings[s]).sort().reverse().map(f =>
  `<div class="flex justify-between border-b pb-1"><span>${S} · ${f}</span><button class="text-rose-700 font-bold" onclick="borrarCierre('${s}','${f}')">Eliminar</button></div>`)).join('') || '<p>Sin registros.</p>');
window.borrarCierre = (sede, fecha) => { if (confirm('¿Eliminar el cierre completo de ' + sede + ' del ' + fecha + '?')) { delete appState.db.closings[sede][fecha]; appState.drafts[sede] = null; saveDB(); abrirEditor(); } };
function botonEditar() {
  if (document.getElementById('btn-editar')) return;
  const b = Object.assign(document.createElement('button'), { id:'btn-editar', textContent:'✎ Editar registros', onclick:abrirEditor, className:'no-print fixed bottom-4 right-4 z-40 bg-stone-900 text-white text-xs font-bold rounded-full px-4 py-3 shadow-lg' });
  document.body.appendChild(b);
}
