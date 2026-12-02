/* LIFE II beach-width viewer.
   Data: data/beaches.json, data/nodes.json, data/beach_<id>.json (made by tools/export_data.py). */
(function () {
  'use strict';

  const TREND_MAX = 1.5;                       // m/yr, limits of the colour scale
  const C_NEG = [215, 25, 28], C_MID = [255, 255, 255], C_POS = [26, 150, 65];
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

  let BEACHES = [], NODES = [], current = null, selectedLine = null;
  const cache = {};

  // ------------------------------------------------------------------ helpers
  function trendColor(v) {
    if (v === null || v === undefined || !isFinite(v)) return '#9e9e9e';
    const t = Math.max(-1, Math.min(1, v / TREND_MAX));
    const a = t < 0 ? C_NEG : C_POS, f = Math.abs(t);
    const c = C_MID.map((m, i) => Math.round(m + (a[i] - m) * f));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }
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
    const stops = [];
    for (let i = 0; i <= 10; i++) stops.push(trendColor(-TREND_MAX + i * 2 * TREND_MAX / 10));
    document.getElementById('legend').innerHTML = `
      <strong>Beach width trend, last 5 years</strong>
      <div class="bar" style="background:linear-gradient(to right, ${stops.join(',')})"></div>
      <div class="ticks"><span>≤ −${TREND_MAX}</span><span>0</span><span>≥ +${TREND_MAX} m/yr</span></div>
      <div class="row"><span class="swatch-line" style="border-color:#111"></span>Back line (width = 0)</div>
      <div class="row"><span class="swatch-line" style="border-color:#00bcd4;border-top-style:dashed"></span>Reference shoreline</div>
      <div class="row"><span class="swatch-node"></span>&nbsp;Wave node (click for storms)</div>`;
  }

  // ------------------------------------------------------------------ overview
  function drawOverview() {
    overviewLayer.clearLayers();
    BEACHES.forEach(b => {
      const m = L.circleMarker(b.centre, {
        radius: 8, color: '#222', weight: 1.5, fillColor: trendColor(b.trend5_median), fillOpacity: 0.95
      }).addTo(overviewLayer);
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
    beachLayer.clearLayers();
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
    beachLayer.clearLayers();
    closeChart();
    map.flyToBounds(L.latLngBounds(b.bounds).pad(0.25), { duration: 1.2 });
    showBeachInfo(b);
    let d;
    try { d = await getJSON(`data/beach_${b.id}.json`); }
    catch (e) { alert('Could not load the data of this beach: ' + e.message); return; }
    if (current !== b) return;                                   // user moved on meanwhile

    d.backline.forEach(p => L.polyline(p, { color: '#111', weight: 3, opacity: 0.95, interactive: false }).addTo(beachLayer));
    d.coastline.forEach(p => L.polyline(p, { color: '#00bcd4', weight: 2, dashArray: '6 5', interactive: false }).addTo(beachLayer));

    d.transects.forEach(t => {
      const line = L.polyline(t.c, { color: trendColor(t.t5), weight: 5, opacity: 1, lineCap: 'butt' }).addTo(beachLayer);
      // wider invisible line: easier to click
      const hit = L.polyline(t.c, { color: '#000', weight: 16, opacity: 0 }).addTo(beachLayer);
      const tip = `Transect ${t.n} · 5-yr trend ${fmt(t.t5, 2, ' m/yr')}`;
      [line, hit].forEach(l => {
        l.bindTooltip(tip, { sticky: true, className: 'tr-tip' });
        l.on('click', () => { selectTransect(line); showTransect(b, d, t); });
      });
      t._line = line;
    });
    // label first and last transects
    [d.transects[0], d.transects[d.transects.length - 1]].forEach(t => {
      L.marker(t.c[1], { icon: L.divIcon({ className: '', html: `<span class="beach-label" style="display:inline-block">${t.n}</span>`, iconSize: [26, 16], iconAnchor: [13, 8] }), interactive: false }).addTo(beachLayer);
    });
  }

  function selectTransect(line) {
    if (selectedLine) selectedLine.setStyle({ weight: 5, color: selectedLine._baseColor || selectedLine.options.color });
    line._baseColor = line._baseColor || line.options.color;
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
        ${b.nourished ? `<tr><td>Nourished</td><td>${b.nourished}</td></tr>` : ''}
        <tr><td>Transects</td><td>${b.n_transects}</td></tr>
        <tr><td>Width 2000–2026 (median of transects)</td><td>${fmtPlain(b.width_m, 1, ' m')}</td></tr>
        <tr><td>Median trend, last 5 yr</td><td>${fmt(b.trend5_median, 2, ' m/yr')}</td></tr>
        <tr><td>Median trend, last 10 yr</td><td>${fmt(b.trend10_median, 2, ' m/yr')}</td></tr>
        <tr><td>Transects retreating (5 yr)</td><td>${fmtPlain(b.pct_retreat5, 0, ' %')}</td></tr>
        <tr><td>Width change, last 5 yr vs mean</td><td>${fmt(b.change5_pct, 1, ' %')}</td></tr>
      </table>
      <p class="small" style="margin:8px 0 0">Click a transect to see its time series.
        <a href="#" id="back-overview">Back to all beaches</a></p>`;
    document.getElementById('back-overview').onclick = e => { e.preventDefault(); showOverview(); };
  }

  // ------------------------------------------------------------------ charts
  const PLOT_CFG = { responsive: true, displaylogo: false,
    modeBarButtonsToRemove: ['select2d', 'lasso2d', 'autoScale2d', 'toggleSpikelines'] };
  const BASE_LAYOUT = {
    margin: { l: 52, r: 14, t: 6, b: 34 }, font: { family: 'Inter, Segoe UI, Roboto, sans-serif', size: 12, color: '#1f2933' },
    paper_bgcolor: '#fff', plot_bgcolor: '#fff', hovermode: 'x unified',
    legend: { orientation: 'h', y: 1.02, yanchor: 'bottom', x: 0, font: { size: 11.5 } },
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

  function showTransect(b, d, t) {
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
      ` · width last 5 yr vs mean ${fmt(t.a5, 1, ' %')}`);
    Plotly.react('chart', traces, layout, PLOT_CFG);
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

  // ------------------------------------------------------------------ start
  Promise.all([getJSON('data/beaches.json'), getJSON('data/nodes.json')]).then(([b, n]) => {
    BEACHES = b; NODES = n;
    const sel = document.getElementById('beach-select');
    BEACHES.forEach(x => sel.insertAdjacentHTML('beforeend', `<option value="${x.id}">${x.id}. ${x.name} (${x.island})</option>`));
    drawLegend(); drawOverview(); drawNodes();
    const m = location.hash.match(/beach=(\d+)/);
    if (m) openBeach(m[1]);
    if (window.innerWidth < 760) { side.classList.add('collapsed'); showBtn.classList.remove('hidden'); }
  }).catch(e => {
    document.getElementById('map').innerHTML = `<p style="padding:20px">Could not load the data (${e.message}).
      If you opened index.html directly from disk, serve the folder instead: <code>python -m http.server</code> in docs/.</p>`;
  });
})();
