"""
Export the LIFE II beach-width results to the light JSON files used by the web viewer (docs/data/).

  python tools/export_data.py RES_PLAYAS_NEW RESULTADOS OUT_DIR

  RES_PLAYAS_NEW : data/res_playas_new (infoplayas.mat, res_no_ciclo_estacional_v7/, transectos/,
                   lineas_costa_auxiliares/)
  RESULTADOS     : resultados_claude/resultados (resultados_por_transecto.csv, tipo_playa.csv,
                   oleaje_16playas/, extremos_16playas/, sla_ventanas/v_todo/sla_por_transecto.csv)
  OUT_DIR        : docs/data

Outputs
  beaches.json      one entry per beach (name, island, type, centre, bounds, summary numbers, wave node)
  nodes.json        wave nodes with their extreme events (start date, CWE, Hs max, duration, direction)
  beach_<id>.json   reference lines, transects (WGS84) with trends, and the monthly series
                    (deseasonalised and 2-yr low-pass) of every transect
"""
import json
import os
import sys
from datetime import datetime

import numpy as np
import pandas as pd
import scipy.io as sio

from scipy.signal import butter, filtfilt

# ---------------------------------------------------------------- 2-yr low-pass (same as the paper)
_B, _A = butter(4, (1 / 2.0) / (12 / 2), 'low')     # 4th-order Butterworth, 2-yr cut-off, monthly data


def lowpass(y, min_valid=24, max_gap=12):
    """Gaps interpolated before filtering and masked afterwards; series with < 24 months or gaps > 12 months
    are returned as NaN (zero-phase filtfilt, odd padding as MATLAB)."""
    y = np.asarray(y, float)
    valid = np.isfinite(y)
    if valid.sum() < min_valid:
        return np.full_like(y, np.nan)
    d = np.diff(np.r_[0, (~valid).astype(int), 0])
    ini, fin = np.where(d == 1)[0], np.where(d == -1)[0] - 1
    if ini.size and (fin - ini + 1).max() > max_gap:
        return np.full_like(y, np.nan)
    t = np.arange(y.size, dtype=float)
    yf = filtfilt(_B, _A, np.interp(t, t[valid], y[valid]), padtype='odd', padlen=3 * (max(len(_A), len(_B)) - 1))
    yf[~valid] = np.nan
    return yf

NAMES = {1: 'Cala Millor', 2: 'Platja de Palma', 3: 'Can Pere Antoni', 4: 'Alcúdia', 5: 'Can Picafort',
         6: 'Es Trenc', 7: 'Son Bou', 8: 'Cala Tirant', 9: "Platja d'en Bossa", 10: 'Es Cavallet',
         11: 'Ses Salines', 12: 'Es Arenals', 13: 'Magaluf S', 14: 'Magaluf N', 15: 'Ses Illetes',
         16: "S'Arenal d'en Castell"}
ISLAND = {1: 'Mallorca', 2: 'Mallorca', 3: 'Mallorca', 4: 'Mallorca', 5: 'Mallorca', 6: 'Mallorca',
          7: 'Menorca', 8: 'Menorca', 9: 'Ibiza', 10: 'Ibiza', 11: 'Ibiza', 12: 'Formentera',
          13: 'Mallorca', 14: 'Mallorca', 15: 'Formentera', 16: 'Menorca'}
NOURISHED = {1: '2002', 4: '2002', 5: '2002', 2: '1986'}


# ---------------------------------------------------------------- UTM 31N -> WGS84 (no pyproj needed)
def utm_to_latlon(x, y, zone=31):
    """Inverse transverse Mercator (Snyder 1987), WGS84 ellipsoid, northern hemisphere. ~1 mm accuracy."""
    a, f = 6378137.0, 1 / 298.257223563
    k0, e2 = 0.9996, f * (2 - f)
    ep2 = e2 / (1 - e2)
    x = np.asarray(x, float) - 500000.0
    y = np.asarray(y, float)
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - np.sqrt(1 - e2)) / (1 + np.sqrt(1 - e2))
    p1 = (mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * np.sin(2 * mu)
          + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * np.sin(4 * mu)
          + (151 * e1 ** 3 / 96) * np.sin(6 * mu) + (1097 * e1 ** 4 / 512) * np.sin(8 * mu))
    c1 = ep2 * np.cos(p1) ** 2
    t1 = np.tan(p1) ** 2
    n1 = a / np.sqrt(1 - e2 * np.sin(p1) ** 2)
    r1 = a * (1 - e2) / (1 - e2 * np.sin(p1) ** 2) ** 1.5
    d = x / (n1 * k0)
    lat = p1 - (n1 * np.tan(p1) / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
                                         + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2 - 3 * c1 ** 2)
                                         * d ** 6 / 720)
    lon = (d - (1 + 2 * t1 + c1) * d ** 3 / 6
           + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * ep2 + 24 * t1 ** 2) * d ** 5 / 120) / np.cos(p1)
    lon0 = np.deg2rad((zone - 1) * 6 - 180 + 3)
    return np.rad2deg(lat), np.rad2deg(lon + lon0)


def ll(x, y, nd=6):
    lat, lon = utm_to_latlon(x, y)
    return [[round(float(a), nd), round(float(b), nd)] for a, b in zip(lat, lon)]


def split_line(xy, jump=150.0):
    """Split a reference line where consecutive vertices are > jump m apart (Magaluf N has 3 stretches)."""
    xy = xy[np.isfinite(xy).all(1)]
    d = np.hypot(*np.diff(xy, axis=0).T)
    cuts = np.where(d > jump)[0] + 1
    return [p for p in np.split(xy, cuts) if len(p) > 1]


def r1(v):
    return None if v is None or not np.isfinite(v) else round(float(v), 2)


def series(v):
    return [None if not np.isfinite(a) else round(float(a), 1) for a in v]


def main(rp, res, out):
    os.makedirs(out, exist_ok=True)
    tr = pd.read_csv(os.path.join(res, 'resultados_por_transecto.csv'))
    tipo = pd.read_csv(os.path.join(res, 'tipo_playa.csv')).set_index('id_playa')['tipo'].to_dict()
    nodos = pd.read_csv(os.path.join(res, 'oleaje_16playas', 'nodos_oleaje_16playas.csv'))
    prof = pd.read_csv(os.path.join(res, 'oleaje_16playas', 'profundidad_nodos.csv')).set_index('id_playa')
    resumen = pd.read_csv(os.path.join(res, 'extremos_16playas', 'resumen_extremos.csv')).set_index('id_playa')
    eventos = pd.read_csv(os.path.join(res, 'extremos_16playas', 'eventos_todas_playas.csv'))
    sla = pd.read_csv(os.path.join(res, 'sla_ventanas', 'v_todo', 'sla_por_transecto.csv'))
    # all windows x filters (order: window-major) for the selectable sea-level layer
    WINS, FILS = ['v_todo', 'v_20', 'v_15', 'v_10'], ['raw', 'lp1', 'lp2', 'lp5']
    sla_w = {w: pd.read_csv(os.path.join(res, 'sla_ventanas', w, 'sla_por_transecto.csv')).set_index(['id_playa', 'transecto'])
             for w in WINS}
    aux = os.path.join(rp, 'lineas_costa_auxiliares')
    tdir = os.path.join(rp, 'transectos')

    # ---- wave nodes (some beaches share one)
    node_of_beach, nodes = {}, []
    for _, r in nodos.iterrows():
        key = (round(r.lon_nodo, 5), round(r.lat_nodo, 5))
        found = [n for n in nodes if (n['lon'], n['lat']) == key]
        if found:
            found[0]['beaches'].append(int(r.id_playa)); node_of_beach[int(r.id_playa)] = found[0]['id']
            continue
        ib = int(r.id_playa)
        ev = eventos[eventos.id_playa == ib].sort_values('inicio')
        ev_list = [{'start': s[:10], 'end': e[:10], 'cwe': round(c / 1000.0, 3), 'hs': round(h, 2),
                    'dur': int(d), 'dir': int(round(dr))}
                   for s, e, c, h, d, dr in zip(ev.inicio, ev.fin, ev.CWE_MJ_m, ev.hs_max_m, ev.duracion_h,
                                                ev.dir_media_pond_deg)]
        n = {'id': len(nodes) + 1, 'lon': key[0], 'lat': key[1], 'beaches': [ib],
             'depth_m': r1(prof.loc[ib, 'profundidad_m']), 'threshold_kW_m': r1(resumen.loc[ib, 'umbral_P_kW_m']),
             'n_events': int(resumen.loc[ib, 'n_eventos']), 'events': ev_list}
        nodes.append(n); node_of_beach[ib] = n['id']
    with open(os.path.join(out, 'nodes.json'), 'w') as f:
        json.dump(nodes, f, separators=(',', ':'), ensure_ascii=False)

    beaches = []
    files = {int(fn[:2]): fn for fn in os.listdir(tdir) if fn.endswith('.mat')}
    for ib in range(1, 17):
        tag = files[ib][len('00_transectos_playa_'):-4]
        T = sio.loadmat(os.path.join(tdir, files[ib]))
        xt, yt = T['xtran'], T['ytran']
        lb = np.loadtxt(os.path.join(aux, f'{ib:02d}_lineback_{tag}.xyz'))[:, :2]
        lc = np.loadtxt(os.path.join(aux, f'{ib:02d}_linecoast2qc_{tag}.xyz'))[:, :2]
        R = sio.loadmat(os.path.join(rp, 'res_no_ciclo_estacional_v7', f'res_playa_{ib}.mat'))
        W = R['ancho_des'].astype(float)
        tm = R['tm'].ravel()
        months = [datetime.fromordinal(int(d) - 366).strftime('%Y-%m') for d in tm]
        t_b = tr[tr.id_playa == ib].set_index('transecto')
        s_b = sla[sla.id_playa == ib].set_index('transecto')

        transects = []
        for k in range(len(xt)):
            n = k + 1
            row = t_b.loc[n] if n in t_b.index else None
            transects.append({
                'n': n,
                'c': ll(xt[k], yt[k]),                          # [landward (back line), seaward]
                't5': r1(row.tend5_m_ano) if row is not None else None,
                't10': r1(row.tend10_m_ano) if row is not None else None,
                'w': r1(row.ancho_medio_m) if row is not None else None,
                'a5': r1(row.deficit5_pct_vs_serie) if row is not None else None,
                'a10': r1(row.deficit10_pct_vs_serie) if row is not None else None,
                # width-SLA correlation, 2-yr low-pass, full record (from 2010 at nourished beaches)
                'r': r1(s_b.loc[n, 'r_lp2']) if n in s_b.index else None,
                'p': (round(float(s_b.loc[n, 'p_lp2']), 3) if n in s_b.index and np.isfinite(s_b.loc[n, 'p_lp2'])
                      else None),
                # r and p for the 16 window x filter combinations (sla_ventanas figure)
                'sr': [r1(sla_w[w].loc[(ib, n), 'r_' + f]) if (ib, n) in sla_w[w].index else None
                       for w in WINS for f in FILS],
                # significance flag (computed from the unrounded p): -1 significant negative, 1 positive, 0 none
                'ss': [None if (ib, n) not in sla_w[w].index or not np.isfinite(sla_w[w].loc[(ib, n), 'p_' + f])
                       else int(np.sign(sla_w[w].loc[(ib, n), 'r_' + f])) * int(sla_w[w].loc[(ib, n), 'p_' + f] < 0.05)
                       for w in WINS for f in FILS],
                'sp': [(round(float(sla_w[w].loc[(ib, n), 'p_' + f]), 3)
                        if (ib, n) in sla_w[w].index and np.isfinite(sla_w[w].loc[(ib, n), 'p_' + f]) else None)
                       for w in WINS for f in FILS],
                'des': series(W[k]),
                'lp': series(lowpass(W[k].copy())),
            })
        allpts = np.vstack([lb, lc, np.c_[xt.ravel(), yt.ravel()]])
        sw = ll([allpts[:, 0].min()], [allpts[:, 1].min()])[0]
        ne = ll([allpts[:, 0].max()], [allpts[:, 1].max()])[0]
        cen = ll([allpts[:, 0].mean()], [allpts[:, 1].mean()])[0]
        bj = {'id': ib, 'name': NAMES[ib], 'months': months,
              'sla_from': [int(sla_w[w].loc[ib, 'desde'].iloc[0]) for w in WINS],   # first year of each window
              'sla': [None if not np.isfinite(v) else round(float(v), 5) for v in np.ravel(R['sla_des'])],  # m
              'regen_from': '2010-01' if ib in (1, 4, 5) else None,          # SLA analysis start (nourished)
              'ty': [round(float(v), 5) for v in (tm - tm[0]) / 365.2425],   # years since first month (trend fits)
              'backline': [ll(p[:, 0], p[:, 1]) for p in split_line(lb)],
              'coastline': [ll(p[:, 0], p[:, 1]) for p in split_line(lc)],
              'transects': transects}
        with open(os.path.join(out, f'beach_{ib}.json'), 'w') as f:
            json.dump(bj, f, separators=(',', ':'), ensure_ascii=False)

        v5 = t_b.tend5_m_ano.dropna()
        beaches.append({
            'id': ib, 'name': NAMES[ib], 'island': ISLAND[ib], 'type': {'natural': 'natural', 'urbanizada': 'urban'}.get(tipo.get(ib, ''), ''),
            'nourished': NOURISHED.get(ib), 'centre': cen, 'bounds': [sw, ne], 'n_transects': int(len(xt)),
            'width_m': r1(t_b.ancho_medio_m.median()),       # median over transects of the 2000-2026 mean
            'trend5_median': r1(v5.median()), 'trend10_median': r1(t_b.tend10_m_ano.dropna().median()),
            'pct_retreat5': r1(100 * (v5 < 0).mean()),
            'change5_pct': r1(t_b.deficit5_pct_vs_serie.dropna().median()),
            'change10_pct': r1(t_b.deficit10_pct_vs_serie.dropna().median()),
            'pct_sla_sig': r1(100 * ((s_b.r_lp2 < 0) & (s_b.p_lp2 < 0.05)).sum() / s_b.r_lp2.notna().sum()),
            'sla_from': int(s_b.desde.iloc[0]),
            'node': node_of_beach.get(ib)})
        print(f'{ib:2d} {NAMES[ib]:22s} {len(xt):4d} transects, {len(months)} months')
    with open(os.path.join(out, 'beaches.json'), 'w') as f:
        json.dump(beaches, f, separators=(',', ':'), ensure_ascii=False)
    print('nodes:', len(nodes))


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    main(*sys.argv[1:4])
