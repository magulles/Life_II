/* LIFE II beach-width viewer.
   Data: data/beaches.json, data/nodes.json, data/beach_<id>.json (made by tools/export_data.py). */
(function () {
  'use strict';

  // colour layers for the transects: variable x period
  const C_MID = [255, 255, 255];
  const LAYERS = {
    trend: { max: 1.5, neg: [215, 25, 28], pos: [26, 150, 65], unit: ' m/yr', d: 2,
             label: 'Beach width trend', key: { 5: 't5', 10: 't10' }, bkey: { 5: 'trend5_median', 10: 'trend10_median' } },
    change: { max: 20, neg: [230, 97, 1], pos: [33, 102, 172], unit: ' %', d: 1,
              label: 'Width change vs 2000–2026 mean', key: { 5: 'a5', 10: 'a10' }, bkey: { 5: 'change5_pct', 10: 'change10_pct' } }
  };
  const C_SLA = '#6a1b9a';                     // marker of transects correlated with sea level
  let VAR = 'trend', PER = 5, SHOW_SLA = true;
  // sea-level correlation layer: window x filter (default: full record, 2-yr low-pass, as in the paper)
  const SLA_WIN = ['Full record', 'Last 20 years', 'Last 15 years', 'Last 10 years'];
  const SLA_FIL = ['raw monthly', '1-yr low-pass', '2-yr low-pass', '5-yr low-pass'];
  let SW = 0, SF = 2, currentData = null;
  const kSLA = () => SW * 4 + SF;
  const OVERVIEW = { center: [39.45, 2.85], zoom: 8 };

  // ------------------------------------------------------------------ map and base layers
  const map = L.map('map', { zoomControl: true, preferCanvas: false }).setView(OVERVIEW.center, OVERVIEW.zoom);
  const pnoa = L.tileLayer(
    'https://www.ign.es/wmts/pnoa-ma?service=WMTS&request=GetTile&version=1.0.0&format=image/jpeg' +
    '&layer=OI.OrthoimageCoverage&style=default&tilematrixset=GoogleMapsCompatible' +
    '&tilematrix={z}&tilerow={y}&tilecol={x}',
    { maxZoom: 20, maxNativeZoom: 19, attribution: 'Orthophoto: PNOA © <a href="https://www.ign.es">IGN</a> (CC BY 4.0)' });
  const esri = L.tileLayer(
    'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    { maxZoom: 20, maxNativeZoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
  const carto = L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png',
    { maxZoom: 20, subdomains: 'abcd', attribution: '© OpenStreetMap contributors © CARTO' });
  pnoa.addTo(map);
  L.control.layers({ 'Orthophoto (PNOA, IGN)': pnoa, 'Satellite (Esri)': esri, 'Light map (CARTO)': carto },
    null, { position: 'topright' }).addTo(map);
  L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);

  const overviewLayer = L.layerGroup().addTo(map);
  const nodeLayer = L.layerGroup().addTo(map);
  const beachLayer = L.layerGroup().addTo(map);
  const slaLayer = L.layerGroup();
  let overviewMarkers = [], transectLines = [];

  let BEACHES = [], NODES = [], current = null, selectedLine = null;
  const cache = {};

  // ------------------------------------------------------------------ helpers
  function colorFor(v, lay = LAYERS[VAR]) {
    if (v === null || v === undefined || !isFinite(v)) return '#9e9e9e';
    const t = Math.max(-1, Math.min(1, v / lay.max));
    const a = t < 0 ? lay.neg : lay.pos, f = Math.abs(t);
    const c = C_MID.map((m, i) => Math.round(m + (a[i] - m) * f));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
  const tVal = t => t[LAYERS[VAR].key[PER]];
  const bVal = b => b[LAYERS[VAR].bkey[PER]];
  const isSig = t => t.ss[kSLA()] === -1;
  const slaTxt = () => `${SLA_WIN[SW].toLowerCase()}, ${SLA_FIL[SF]}`;
  function pctSig(d) {
    const v = d.transects.map(t => t.ss[kSLA()]).filter(x => x !== null);
    return v.length ? 100 * v.filter(x => x === -1).length / v.length : null;
  }
  const periodTxt = () => PER === 5 ? 'last 5 years (2021–2026)' : 'last 10 years (2016–2026)';
  const fmt = (v, d = 2, unit = '') =>
    (v === null || v === undefined || !isFinite(v)) ? '–' :
      `${v > 0 ? '+' : (v < 0 ? '−' : '')}${Math.abs(v).toFixed(d)}${unit}`;
  const fmtPlain = (v, d = 1, unit = '') =>
    (v === null || v === undefined || !isFinite(v)) ? '–' : `${v.toFixed(d)}${unit}`;
  async function getJSON(url) {
    if (cache[url]) return cache[url];
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    return (cache[url] = await r.json());
  }

  // ------------------------------------------------------------------ legend
  function drawLegend() {
    const lay = LAYERS[VAR], stops = [];
    for (let i = 0; i <= 10; i++) stops.push(colorFor(-lay.max + i * 2 * lay.max / 10));
    document.getElementById('legend').innerHTML = `
      <strong>${lay.label}</strong><div class="small" style="margin:0">${periodTxt()}</div>
      <div class="bar" style="background:linear-gradient(to right, ${stops.join(',')})"></div>
      <div class="ticks"><span>≤ −${lay.max}</span><span>0</span><span>≥ +${lay.max}${lay.unit}</span></div>
      ${SHOW_SLA ? `<div class="row"><span class="swatch-sla"></span>Significant negative correlation with sea level<br>(${slaTxt()})</div>` : ''}
      <div class="row"><span class="swatch-line" style="border-color:#111"></span>Back line (width = 0)</div>
      <div class="row"><span class="swatch-line" style="border-color:#00bcd4;border-top-style:dashed"></span>Reference shoreline</div>
      <div class="row"><span class="swatch-node"></span>&nbsp;Wave node (click for storms)</div>`;
  }

  // ------------------------------------------------------------------ overview
  function drawOverview() {
    overviewLayer.clearLayers();
    overviewMarkers = [];
    BEACHES.forEach(b => {
      const m = L.circleMarker(b.centre, {
        radius: 8, color: '#222', weight: 1.5, fillColor: colorFor(bVal(b)), fillOpacity: 0.95
      }).addTo(overviewLayer);
      m._beach = b; overviewMarkers.push(m);
      m.bindTooltip(`${b.id}. ${b.name}`, { permanent: true, direction: 'right', offset: [8, 0], className: 'beach-label' });
      m.on('click', () => openBeach(b.id));
    });
  }

  function drawNodes() {
    nodeLayer.clearLayers();
    NODES.forEach(n => {
      const icon = L.divIcon({ className: '', html: '<div class="swatch-node" style="width:12px;height:12px"></div>',
        iconSize: [14, 14], iconAnchor: [7, 7] });
      const names = n.beaches.map(id => BEACHES.find(b => b.id === id).name).join(' / ');
      L.marker([n.lat, n.lon], { icon, keyboard: true, title: `Wave node: ${names}` })
        .bindTooltip(`Wave node · ${names}`, { direction: 'top', offset: [0, -6] })
        .on('click', () => showNode(n))
        .addTo(nodeLayer);
    });
  }

  function showOverview() {
    current = null;
    beachLayer.clearLayers(); slaLayer.clearLayers(); map.removeLayer(slaLayer); transectLines = []; currentData = null;
    overviewLayer.addTo(map);
    document.getElementById('beach-info').classList.add('hidden');
    document.getElementById('beach-select').value = '';
    map.flyTo(OVERVIEW.center, OVERVIEW.zoom, { duration: 1.0 });
    history.replaceState(null, '', location.pathname);
  }

  // ------------------------------------------------------------------ beach view
  async function openBeach(id) {
    const b = BEACHES.find(x => x.id === +id);
    if (!b) return;
    current = b;
    document.getElementById('beach-select').value = String(b.id);
    history.replaceState(null, '', `#beach=${b.id}`);
    map.removeLayer(overviewLayer);
    beachLayer.clearLayers(); slaLayer.clearLayers(); transectLines = []; currentData = null;
    closeChart();
    map.flyToBounds(L.latLngBounds(b.bounds).pad(0.25), { duration: 1.2 });
    showBeachInfo(b);
    let d;
    try { d = await getJSON(`data/beach_${b.id}.json`); }
    catch (e) { alert('Could not load the data of this beach: ' + e.message); return; }
    if (current !== b) return;                                   // user moved on meanwhile
    currentData = d;
    showBeachInfo(b);

    d.backline.forEach(p => L.polyline(p, { color: '#111', weight: 3, opacity: 0.95, interactive: false }).addTo(beachLayer));
    d.coastline.forEach(p => L.polyline(p, { color: '#00bcd4', weight: 2, dashArray: '6 5', interactive: false }).addTo(beachLayer));

    d.transects.forEach(t => {
      const line = L.polyline(t.c, { color: colorFor(tVal(t)), weight: 5, opacity: 1, lineCap: 'butt' }).addTo(beachLayer);
      // wider invisible line: easier to click
      const hit = L.polyline(t.c, { color: '#000', weight: 16, opacity: 0 }).addTo(beachLayer);
      const tip = () => `Transect ${t.n} · ${LAYERS[VAR].label.toLowerCase()}, last ${PER} yr: ` +
        `${fmt(tVal(t), LAYERS[VAR].d, LAYERS[VAR].unit)}` +
        (isSig(t) ? `<br>Correlated with sea level (r = ${fmt(t.sr[kSLA()], 2)}; ${slaTxt()})` : '');
      t._tip = tip;
      [line, hit].forEach(l => {
        l.bindTooltip(tip, { sticky: true, className: 'tr-tip' });
        l.on('click', () => { selectTransect(line); showTransect(b, d, t); });
      });
      line._t = t; transectLines.push(line);
    });
    drawSLA(b, d);
    if (SHOW_SLA) slaLayer.addTo(map);
    // label first and last transects
    [d.transects[0], d.transects[d.transects.length - 1]].forEach(t => {
      L.marker(t.c[1], { icon: L.divIcon({ className: '', html: `<span class="beach-label" style="display:inline-block">${t.n}</span>`, iconSize: [26, 16], iconAnchor: [13, 8] }), interactive: false }).addTo(beachLayer);
    });
  }

  function drawSLA(b, d) {
    slaLayer.clearLayers();
    d.transects.forEach(t => {
      if (!isSig(t)) return;
      const line = transectLines.find(l => l._t === t);
      L.circleMarker(t.c[1], { radius: 5, color: '#fff', weight: 1.5, fillColor: C_SLA, fillOpacity: 1 })
        .bindTooltip(t._tip, { className: 'tr-tip' })
        .on('click', () => { selectTransect(line); showTransect(b, d, t); })
        .addTo(slaLayer);
    });
  }

  function selectTransect(line) {
    if (selectedLine) selectedLine.setStyle({ weight: 5 });
    line.setStyle({ weight: 9 });
    line.bringToFront();
    selectedLine = line;
  }

  function showBeachInfo(b) {
    const el = document.getElementById('beach-info');
    el.classList.remove('hidden');
    el.innerHTML = `
      <h2>${b.id}. ${b.name}</h2>
      <table>
        <tr><td>Island</td><td>${b.island}</td></tr>
        <tr><td>Type</td><td>${b.type === 'natural' ? 'Natural (dunes)' : 'Urban (promenade, buildings)'}</td></tr>
        ${b.nourished ? `<tr><td>Nourished</td><td>${b.nourished}${b.nourished === '2002' ? ' †' : ''}</td></tr>` : ''}
        <tr><td>Transects</td><td>${b.n_transects}</td></tr>
        <tr><td>Width 2000–2026 (median of transects)</td><td>${fmtPlain(b.width_m, 1, ' m')}</td></tr>
        <tr><td>Median trend, last 5 yr</td><td>${fmt(b.trend5_median, 2, ' m/yr')}</td></tr>
        <tr><td>Median trend, last 10 yr</td><td>${fmt(b.trend10_median, 2, ' m/yr')}</td></tr>
        <tr><td>Transects retreating (5 yr)</td><td>${fmtPlain(b.pct_retreat5, 0, ' %')}</td></tr>
        <tr><td>Width change, last 5 yr vs mean</td><td>${fmt(b.change5_pct, 1, ' %')}</td></tr>
        <tr><td>Width change, last 10 yr vs mean</td><td>${fmt(b.change10_pct, 1, ' %')}</td></tr>
        <tr><td>Transects correlated with sea level<br><span class="small">${slaTxt()}${currentData && currentData.sla_from[SW] > (2026 - [26, 19, 14, 9][SW]) ? `, from ${currentData.sla_from[SW]}` : ''}</span></td>
          <td>${currentData ? fmtPlain(pctSig(currentData), 0, ' %') : '…'}</td></tr>
      </table>
      ${b.nourished === '2002' ? `<p class="small" style="margin:6px 0 0">† The 2002 nourishment adds a step to the width at the beginning of the record, unrelated to sea level: correlations over the full record or the last 20 years should be read with caution.</p>` : ''}
      <p class="small" style="margin:8px 0 0">Click a transect to see its time series.
        <a href="#" id="back-overview">Back to all beaches</a></p>`;
    document.getElementById('back-overview').onclick = e => { e.preventDefault(); showOverview(); };
  }

  function restyle() {
    transectLines.forEach(l => { const c = colorFor(tVal(l._t)); l._baseColor = c; l.setStyle({ color: c }); });
    overviewMarkers.forEach(m => m.setStyle({ fillColor: colorFor(bVal(m._beach)) }));
    drawLegend();
  }
  function setupControls() {
    document.querySelectorAll('#seg-var button, #seg-per button').forEach(btn => btn.onclick = () => {
      const grp = btn.parentElement;
      grp.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn));
      if (grp.id === 'seg-var') VAR = btn.dataset.v; else PER = +btn.dataset.v;
      restyle();
    });
    document.querySelectorAll('#seg-win button, #seg-fil button').forEach(btn => btn.onclick = () => {
      const grp = btn.parentElement;
      grp.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === btn));
      if (grp.id === 'seg-win') SW = +btn.dataset.v; else SF = +btn.dataset.v;
      if (current && currentData) { drawSLA(current, currentData); showBeachInfo(current); }
      drawLegend();
      if (lastTransect) showTransect(...lastTransect);
    });
    document.getElementById('chk-sla').onchange = e => {
      SHOW_SLA = e.target.checked;
      document.getElementById('sla-opts').classList.toggle('dim', !SHOW_SLA);
      if (SHOW_SLA && current) slaLayer.addTo(map); else map.removeLayer(slaLayer);
      drawLegend();
    };
  }

  // ------------------------------------------------------------------ width vs sea level (same procedure as the paper)
  // 4th-order Butterworth low-pass (1, 2, 5 yr; monthly data), zero phase as scipy.signal.filtfilt (odd padding, 12)
  const BW = {"1": {"b": [0.0025764344253226203, 0.010305737701290481, 0.015458606551935723, 0.010305737701290481, 0.0025764344253226203], "a": [1.0, -2.6386277438912478, 2.769309786151488, -1.339280761265205, 0.2498216698101263], "zi": [0.9974235655746808, -1.6515099160178668, 1.1023412635816956, -0.24724523538480456]}, "2": {"b": [0.00021313872697507864, 0.0008525549079003145, 0.0012788323618504718, 0.0008525549079003145, 0.00021313872697507864], "a": [1.0, -3.3168079106244175, 4.174245550076573, -2.3574027805622575, 0.5033753607417041], "zi": [0.9997868612728604, -2.3178736042589123, 1.855093113455124, -0.5031622220146463]}, "5": {"b": [6.578543204706616e-06, 2.6314172818826465e-05, 3.94712592282397e-05, 2.6314172818826465e-05, 6.578543204706616e-06], "a": [1.0, -3.726414498672261, 5.216048195246091, -3.250018257412984, 0.7604898175304292], "zi": [0.999993421457257, -2.7264473913895433, 2.4895613325997275, -0.7604832389875755]}};
  const FILT_YR = [0, 1, 2, 5], WIN_YR = [null, 20, 15, 10];
  function lfilter(b, a, x, zi) {
    const n = b.length - 1, z = zi.slice(), y = new Array(x.length);
    for (let k = 0; k < x.length; k++) {
      const yk = b[0] * x[k] + z[0];
      for (let i = 0; i < n - 1; i++) z[i] = b[i + 1] * x[k] + z[i + 1] - a[i + 1] * yk;
      z[n - 1] = b[n] * x[k] - a[n] * yk;
      y[k] = yk;
    }
    return y;
  }
  function filtfilt(P, x) {
    const { b, a, zi } = BW[P], pl = 12, N = x.length;
    if (N <= pl) return null;
    const ext = [];
    for (let i = pl; i >= 1; i--) ext.push(2 * x[0] - x[i]);
    for (let i = 0; i < N; i++) ext.push(x[i]);
    for (let i = N - 2; i >= N - 1 - pl; i--) ext.push(2 * x[N - 1] - x[i]);
    let y = lfilter(b, a, ext, zi.map(v => v * ext[0])).reverse();
    y = lfilter(b, a, y, zi.map(v => v * y[0])).reverse();
    return y.slice(pl, pl + N);
  }
  function interpGaps(y) {                       // linear interpolation; null if < 24 data or a gap > 12 months
    const idx = []; y.forEach((v, i) => { if (v !== null && isFinite(v)) idx.push(i); });
    if (idx.length < 24) return null;
    for (let k = 1; k < idx.length; k++) if (idx[k] - idx[k - 1] - 1 > 12) return null;
    if (idx[0] > 12 || y.length - 1 - idx[idx.length - 1] > 12) return null;
    return y.map((v, i) => {
      if (v !== null && isFinite(v)) return v;
      if (i < idx[0]) return y[idx[0]];
      if (i > idx[idx.length - 1]) return y[idx[idx.length - 1]];
      let k = 1; while (idx[k] < i) k++;
      const i0 = idx[k - 1], i1 = idx[k];
      return y[i0] + (y[i1] - y[i0]) * (i - i0) / (i1 - i0);
    });
  }
  function slaCompare(d, t) {
    let i0 = 0;
    if (WIN_YR[SW]) i0 = Math.max(0, d.months.length - WIN_YR[SW] * 12);
    if (d.regen_from) i0 = Math.max(i0, d.months.findIndex(m => m >= d.regen_from));
    const months = d.months.slice(i0), w = t.des.slice(i0), s = d.sla.slice(i0);
    const wi = interpGaps(w), si = interpGaps(s);
    if (!wi || !si) return null;
    const P = FILT_YR[SF];
    const wf = P ? filtfilt(P, wi) : wi, sf = P ? filtfilt(P, si) : si;
    if (!wf || !sf) return null;
    const v = w.map(x => x !== null && isFinite(x));
    const W = wf.filter((_, i) => v[i]), S = sf.filter((_, i) => v[i]);
    const mean = a => a.reduce((p, c) => p + c, 0) / a.length;
    const mw = mean(W), ms = mean(S);
    let sxy = 0, sxx = 0, syy = 0;
    for (let i = 0; i < W.length; i++) { sxy += (W[i] - mw) * (S[i] - ms); sxx += (W[i] - mw) ** 2; syy += (S[i] - ms) ** 2; }
    const sdw = Math.sqrt(sxx / W.length), sds = Math.sqrt(syy / S.length);
    return {
      r: sxy / Math.sqrt(sxx * syy), months,
      zw: wf.map((x, i) => v[i] ? (x - mw) / sdw : null), zs: sf.map(x => (x - ms) / sds),
      w: wf.map((x, i) => v[i] ? x : null), s: sf
    };
  }
  window.__slaCompare = slaCompare;              // used by the offline test

  function drawSlaPlot(b, d, t) {
    const el = document.getElementById('chart2');
    const c = slaCompare(d, t);
    // purge before touching the DOM: clearing innerHTML of a live Plotly div leaves it unable to redraw
    Plotly.purge(el);
    el.innerHTML = '';
    if (!c) { el.innerHTML = '<p class="small" style="padding:20px">Not enough data for this period.</p>'; return; }
    const k = kSLA();
    const sig = t.ss[k] === -1 ? 'significant negative' : t.ss[k] === 1 ? 'significant positive' : 'not significant';
    // anomalies relative to the mean of the chosen period (months with width data), so that the
    // background (full record, raw monthly) and the selected series share the same zero
    const mean = a => { const v = a.filter(x => x !== null && isFinite(x)); return v.reduce((p, q) => p + q, 0) / v.length; };
    const mw = mean(c.w), ms = mean(c.s.filter((_, i) => c.w[i] !== null));
    const xAll = d.months.map(m => m + '-15'), x = c.months.map(m => m + '-15');
    const wRaw = t.des.map(v => v === null ? null : v - mw);
    const sRaw = d.sla.map(v => v === null ? null : (v - ms) * 100);
    const wSel = c.w.map(v => v === null ? null : v - mw);
    const sSel = c.s.map(v => (v - ms) * 100);
    const traces = [
      { x: xAll, y: wRaw, name: 'Width, full record, raw', mode: 'lines', line: { color: 'rgba(17,17,17,0.22)', width: 1 },
        connectgaps: false, hovertemplate: 'Width raw %{y:.1f} m<extra></extra>' },
      { x: xAll, y: sRaw, name: 'SLA, full record, raw', yaxis: 'y2', mode: 'lines',
        line: { color: 'rgba(21,101,192,0.28)', width: 1 }, hovertemplate: 'SLA raw %{y:.1f} cm<extra></extra>' },
      { x, y: wSel, name: `Width, ${SLA_FIL[SF]}`, mode: 'lines', line: { color: '#111', width: 2.2 },
        connectgaps: false, hovertemplate: 'Width %{y:.1f} m<extra></extra>' },
      { x, y: sSel, name: `SLA, ${SLA_FIL[SF]}`, yaxis: 'y2', mode: 'lines', line: { color: '#1565c0', width: 2.2 },
        hovertemplate: 'SLA %{y:.1f} cm<extra></extra>' }
    ];
    // symmetric ranges so that both zero lines coincide
    const absmax = a => Math.max(...a.filter(v => v !== null && isFinite(v)).map(Math.abs));
    const rw = 1.05 * absmax(wRaw), rs = 1.05 * absmax(sRaw);
    const layout = JSON.parse(JSON.stringify(BASE_LAYOUT));
    layout.yaxis.title = { text: 'Beach width anomaly (m)', standoff: 6 };
    layout.yaxis.range = [-rw, rw]; layout.yaxis.zeroline = true; layout.yaxis.zerolinecolor = '#9aa5ad';
    layout.yaxis2 = { title: { text: 'Sea-level anomaly (cm)', standoff: 6, font: { color: '#1565c0' } },
      overlaying: 'y', side: 'right', range: [-rs, rs], showgrid: false, zeroline: false,
      tickfont: { color: '#1565c0' }, linecolor: '#9aa5ad' };
    if (c.months[0] > d.months[0]) {          // shade the period used for the correlation
      layout.shapes = [{ type: 'rect', xref: 'x', yref: 'paper', x0: x[0], x1: x[x.length - 1], y0: 0, y1: 1,
        fillcolor: 'rgba(106,27,154,0.05)', line: { width: 0 }, layer: 'below' }];
    }
    layout.annotations = [{ xref: 'paper', yref: 'paper', x: 1, y: 1.0, yanchor: 'bottom', xanchor: 'right', showarrow: false,
      text: `${SLA_WIN[SW]} (${c.months[0].slice(0, 4)}–2026), ${SLA_FIL[SF]} · r = ${fmt(t.sr[k], 2)}, ` +
        `p = ${t.sp[k] !== null ? t.sp[k].toFixed(3) : '–'} (${sig})`,
      font: { size: 12, color: t.ss[k] === -1 ? C_SLA : '#1f2933' } }];
    Plotly.newPlot(el, traces, layout, PLOT_CFG);
  }

  // ------------------------------------------------------------------ charts
  const PLOT_CFG = { responsive: true, displaylogo: false,
    modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d', 'toggleSpikelines'] };
  const BASE_LAYOUT = {
    margin: { l: 52, r: 60, t: 4, b: 24 }, font: { family: 'Inter, Segoe UI, Roboto, sans-serif', size: 12, color: '#1f2933' },
    paper_bgcolor: '#fff', plot_bgcolor: '#fff', hovermode: 'x unified',
    legend: { orientation: 'h', y: 1.0, yanchor: 'bottom', x: 0, font: { size: 11 } },
    xaxis: { type: 'date', gridcolor: '#eceff1', linecolor: '#9aa5ad', range: ['2000-01-01', '2026-12-31'] },
    yaxis: { gridcolor: '#eceff1', linecolor: '#9aa5ad', zeroline: false }
  };

  function openChart(title, sub) {
    document.getElementById('chart-title').textContent = title;
    document.getElementById('chart-sub').innerHTML = sub;
    document.getElementById('chart-panel').classList.remove('hidden');
  }
  function closeChart() {
    document.getElementById('chart-panel').classList.add('hidden');
    lastTransect = null;
    if (selectedLine) { selectedLine.setStyle({ weight: 5 }); selectedLine = null; }
  }

  function linfit(x, y) {
    let n = 0, sx = 0, sy = 0, sxx = 0, sxy = 0;
    for (let i = 0; i < x.length; i++) {
      if (y[i] === null || !isFinite(y[i])) continue;
      n++; sx += x[i]; sy += y[i]; sxx += x[i] * x[i]; sxy += x[i] * y[i];
    }
    if (n < 24) return null;
    const m = (n * sxy - sx * sy) / (n * sxx - sx * sx);
    return { m, b: (sy - m * sx) / n };
  }

  function keepVisible(latlng) {          // pan so the clicked transect is not hidden behind the chart panel
    requestAnimationFrame(() => {
      const panel = document.getElementById('chart-panel').getBoundingClientRect();
      const mapBox = document.getElementById('map').getBoundingClientRect();
      const visH = panel.top - mapBox.top;
      const pt = map.latLngToContainerPoint(latlng);
      if (pt.y > visH - 30 || pt.y < 30) map.panBy([0, pt.y - visH / 2], { animate: true });
    });
  }
  let lastTransect = null;
  function showTransect(b, d, t) {
    lastTransect = [b, d, t];
    const x = d.months.map(m => m + '-15');
    const vals = t.des.filter(v => v !== null);
    const mean = vals.reduce((a, c) => a + c, 0) / (vals.length || 1);
    const traces = [
      { x, y: t.des, name: 'Monthly (deseasonalised)', mode: 'lines', line: { color: '#b0b8bf', width: 1 },
        connectgaps: false, hovertemplate: '%{y:.1f} m' },
      { x, y: t.lp, name: '2-yr low-pass', mode: 'lines', line: { color: '#111', width: 2.2 },
        connectgaps: false, hovertemplate: '%{y:.1f} m' },
      { x: [x[0], x[x.length - 1]], y: [mean, mean], name: 'Full-record mean', mode: 'lines',
        line: { color: '#111', width: 1.2, dash: 'dashdot' }, hoverinfo: 'skip' }
    ];
    // linear fits of the low-pass series over the last 10 and 5 years (as in the paper)
    const tEnd = d.ty[d.ty.length - 1];
    [[10, '#ff7f0e'], [5, '#1565c0']].forEach(([yrs, col]) => {
      const n0 = d.ty.findIndex(v => v >= tEnd - yrs - 1e-9);
      const xs = [], ys = [];
      for (let i = n0; i < d.ty.length; i++) { xs.push(d.ty[i]); ys.push(t.lp[i]); }
      const f = linfit(xs, ys);
      if (!f) return;
      traces.push({ x: [x[n0], x[x.length - 1]], y: [f.m * xs[0] + f.b, f.m * xs[xs.length - 1] + f.b],
        name: `Linear fit, last ${yrs} years (${fmt(f.m, 2, ' m/yr')})`, mode: 'lines',
        line: { color: col, width: 3, dash: 'dash' }, hoverinfo: 'skip' });
    });
    const layout = JSON.parse(JSON.stringify(BASE_LAYOUT));
    layout.yaxis.title = { text: 'Beach width (m)', standoff: 6 };
    openChart(`${b.name} · transect ${t.n} of ${d.transects.length}`,
      `Mean width ${fmtPlain(t.w, 1, ' m')} · trend last 5 yr ${fmt(t.t5, 2, ' m/yr')} · last 10 yr ${fmt(t.t10, 2, ' m/yr')}` +
      ` · width vs mean: last 5 yr ${fmt(t.a5, 1, ' %')}, last 10 yr ${fmt(t.a10, 1, ' %')}` +
      (t.sr[kSLA()] !== null ? `<br>Correlation with sea level (${slaTxt()}, ${d.sla_from[SW]}–2026): r = ${fmt(t.sr[kSLA()], 2)}, ` +
        `p = ${t.sp[kSLA()] !== null ? t.sp[kSLA()].toFixed(3) : '–'}` +
        (t.ss[kSLA()] === -1 ? ' · <strong style="color:' + C_SLA + '">significant negative</strong>' :
          t.ss[kSLA()] === 1 ? ' · significant positive' : ' · not significant') : ''));
    Plotly.react('chart', traces, layout, PLOT_CFG);
    document.getElementById('chart-panel').classList.add('two');
    drawSlaPlot(b, d, t);
    keepVisible(t.c[1]);
  }

  function showNode(n) {
    const names = n.beaches.map(id => BEACHES.find(b => b.id === id).name).join(' / ');
    const ev = n.events;
    const ranked = ev.map((e, i) => [e.cwe, i]).sort((a, b) => b[0] - a[0]).slice(0, 5);
    const top = ranked.map(([, i], k) => ({ e: ev[i], k: k + 1 }));
    const traces = [
      { type: 'bar', x: ev.map(e => e.start), y: ev.map(e => e.cwe), name: 'CWE of each extreme event',
        marker: { color: '#4d5560' }, width: 1000 * 3600 * 24 * 40,
        customdata: ev.map(e => [e.hs, e.dur, e.dir, e.end]),
        hovertemplate: '%{x|%d %b %Y}<br>CWE %{y:.1f} GJ/m<br>Hs max %{customdata[0]:.1f} m<br>' +
          'Duration %{customdata[1]} h · mean direction %{customdata[2]}°<extra></extra>' },
      { type: 'scatter', mode: 'markers+text', x: top.map(o => o.e.start), y: top.map(o => o.e.cwe),
        text: top.map(o => String(o.k)), textposition: 'middle right', textfont: { size: 11 },
        marker: { symbol: 'star', size: 13, color: '#d62728', line: { color: '#fff', width: 0.5 } },
        name: '5 largest events (ranked)', hoverinfo: 'skip' }
    ];
    const layout = JSON.parse(JSON.stringify(BASE_LAYOUT));
    layout.hovermode = 'closest';
    layout.yaxis.title = { text: 'CWE (GJ/m)', standoff: 6 };
    layout.yaxis.rangemode = 'tozero';
    layout.bargap = 0;
    document.getElementById('chart-panel').classList.remove('two');
    openChart(`Extreme wave events · node of ${names}`,
      `Wave node ${n.lat.toFixed(3)}° N, ${n.lon.toFixed(3)}° E · depth ${fmtPlain(n.depth_m, 0, ' m')} · ` +
      `${n.n_events} events with wave power above the local 99.5th percentile (${fmtPlain(n.threshold_kW_m, 1, ' kW/m')}), ` +
      `lasting more than 6 h. CMEMS MEDSEA wave reanalysis, 2000–2026.`);
    Plotly.react('chart', traces, layout, PLOT_CFG);
  }

  // ------------------------------------------------------------------ UI wiring
  document.getElementById('close-chart').onclick = closeChart;
  document.getElementById('beach-select').onchange = e => e.target.value ? openBeach(e.target.value) : showOverview();
  const side = document.getElementById('sidebar'), showBtn = document.getElementById('show-sidebar');
  document.getElementById('toggle-sidebar').onclick = () => { side.classList.add('collapsed'); showBtn.classList.remove('hidden'); setTimeout(() => map.invalidateSize(), 300); };
  showBtn.onclick = () => { side.classList.remove('collapsed'); showBtn.classList.add('hidden'); setTimeout(() => map.invalidateSize(), 300); };
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeChart(); });
  window.addEventListener('hashchange', () => {
    const m = location.hash.match(/beach=(\d+)/);
    if (m && (!current || current.id !== +m[1])) openBeach(m[1]);
  });

  // ------------------------------------------------------------------ start
  Promise.all([getJSON('data/beaches.json'), getJSON('data/nodes.json')]).then(([b, n]) => {
    BEACHES = b; NODES = n;
    const sel = document.getElementById('beach-select');
    BEACHES.forEach(x => sel.insertAdjacentHTML('beforeend', `<option value="${x.id}">${x.id}. ${x.name} (${x.island})</option>`));
    setupControls(); drawLegend(); drawOverview(); drawNodes();
    const m = location.hash.match(/beach=(\d+)/);
    if (m) openBeach(m[1]);
    if (window.innerWidth < 760) { side.classList.add('collapsed'); showBtn.classList.remove('hidden'); }
  }).catch(e => {
    document.getElementById('map').innerHTML = `<p style="padding:20px">Could not load the data (${e.message}).
      If you opened index.html directly from disk, serve the folder instead: <code>python -m http.server</code> in docs/.</p>`;
  });
})();
