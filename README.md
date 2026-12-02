# LIFE II · Beach width change in the Balearic Islands (2000–2026)

Interactive viewer of satellite-derived beach width at 16 sandy beaches of Mallorca, Menorca, Ibiza and
Formentera.

**Live site:** https://magulles.github.io/Life_II/

## What it shows

- A map of the Balearic Islands with the 16 beaches, coloured by their median beach width trend over the last
  5 years.
- For each beach: the back line, the reference shoreline and the shore-normal transects (≈30 m apart), each one
  coloured by its beach width trend over the last 5 years (2021–2026).
- Click a transect to see its monthly beach width (deseasonalised), the 2-year low-pass filtered series, the
  full-record mean and the linear fit over the last 5 years.
- Click a wave node to see the extreme wave events (wave power above the local 99.5th percentile, lasting more
  than 6 h) and their cumulative wave energy (CWE).

## Data and methods

- Shorelines: [CoastSat](https://github.com/kvos/CoastSat) (Vos et al., 2019) from Landsat 5, 7, 8, 9 and
  Sentinel-2, January 2000 – October 2026, quality-controlled with a 50 m buffer around a reference shoreline.
- Beach width: distance from the back line to the shoreline along each transect; monthly means, seasonal cycle
  removed (annual and semiannual harmonics), 4th-order Butterworth low-pass filter with a 2-year cut-off.
- Trends: least-squares fit of the filtered series over the last 5 and 10 years.
- Waves: Copernicus Marine Service, Mediterranean Sea wave reanalysis (MEDSEA_MULTIYEAR_WAV_006_012).
- Base maps: PNOA orthophotos © Instituto Geográfico Nacional (CC BY 4.0), Esri World Imagery, CARTO.

Reference: Agulles, M. et al. (in preparation). IMEDEA (CSIC-UIB).

## Repository layout

```
docs/                 the web site (served by GitHub Pages)
  index.html
  css/style.css
  js/app.js           map (Leaflet) and charts (Plotly)
  data/               JSON produced by tools/export_data.py
    beaches.json      beach list and summary numbers
    nodes.json        wave nodes and their extreme events
    beach_<id>.json   reference lines, transects and monthly series of each beach
tools/export_data.py  exports the analysis results to docs/data
```

## Updating the data

```bash
python tools/export_data.py <data/res_playas_new> <resultados_claude/resultados> docs/data
```

Requires Python 3 with numpy, pandas and scipy.

## Running it locally

The page loads its data with `fetch`, so it must be served, not opened as a file:

```bash
cd docs
python -m http.server 8000
# open http://localhost:8000
```
