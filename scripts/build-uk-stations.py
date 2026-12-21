# Builds src/data/ukStations.json: Great Britain's rail, Underground, DLR, Metro, Subway and tram stations with their
# positions, from NaPTAN (Department for Transport, Open Government Licence v3.0). Run again to refresh:
#   python3 scripts/build-uk-stations.py
# Each row: [name, type, lat, lng]. Heritage railways are left out. Northern Ireland is not in NaPTAN.
import csv, io, json, re, sys, urllib.request

URL = 'https://naptan.api.dft.gov.uk/v1/access-nodes?dataFormat=csv'
raw = urllib.request.urlopen(URL, timeout=300).read().decode('utf-8')
rows = []
for r in csv.DictReader(io.StringIO(raw)):
    if r['StopType'] not in ('RLY', 'MET') or r['Status'] != 'active' or not r['Latitude']:
        continue
    n = r['CommonName'].strip()
    if re.search(r'Railway\)|Rly\)|Heritage|Steam|Light Railway|Miniature|Funicular|Cliff', n, re.I):
        continue
    t = 'Rail'
    if r['StopType'] == 'MET':
        if re.search(r'Underground', n, re.I): t = 'Underground'
        elif re.search(r'DLR', n): t = 'DLR'
        elif re.search(r'Tyne and Wear', n, re.I): t = 'Metro'
        elif re.search(r'\bSPT\b|Subway', n): t = 'Subway'
        else: t = 'Tram'
    clean = re.sub(r'\s*\([^)]*(?:Metro|Metrolink|Tram|Supertram|NET|Tramlink)[^)]*\)\s*$', '', n)
    clean = re.sub(r'\s+(Rail Station|Railway Station|Underground Station|DLR Station|Tram Stop|Metro Station|Subway Station|Station)$', '', clean, flags=re.I)
    clean = re.sub(r'\s+(LL|HL|SPT)$', '', clean).strip()
    rows.append([clean, t, round(float(r['Latitude']), 5), round(float(r['Longitude']), 5)])
out = []
for r in rows:
    if any(o[0] == r[0] and o[1] == r[1] and abs(o[2] - r[2]) < 0.003 and abs(o[3] - r[3]) < 0.005 for o in out[-60:]):
        continue
    out.append(r)
with open('src/data/ukStations.json', 'w') as f:
    json.dump(out, f, separators=(',', ':'))
print(f'{len(out)} stations written to src/data/ukStations.json', file=sys.stderr)
