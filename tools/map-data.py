#!/usr/bin/env python3
"""Rebuilds src/map/map-data.json: state highways and the Columbia (WSDOT), large lakes
and Washington's shoreline (Census), and the border including the sea (WSDOT).

Run: python3 tools/map-data.py
Coordinates are whole ten-thousandths of a degree; each line starts at a point
and continues with differences.
"""
import io, json, math, pathlib, re, urllib.parse, urllib.request, zipfile

WSDOT = 'https://data.wsdot.wa.gov/arcgis/rest/services/Shared/'
CENSUS = 'https://www2.census.gov/geo/tiger/GENZ2023/kml/cb_2023_us_state_500k.zip'
LAKES = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Hydro/MapServer/1'
OUT = pathlib.Path(__file__).parent.parent / 'src/map/map-data.json'


def query(url, tolerance, where='1=1', **extra):
    args = urllib.parse.urlencode({'where': where, 'outFields': '*', 'outSR': 4326, 'geometryPrecision': 4,
                                   'maxAllowableOffset': tolerance, 'f': 'json', **extra})
    with urllib.request.urlopen(f'{url}/query?{args}', timeout=60) as res:
        return json.load(res)['features']


def simplify(points, tolerance):
    keep, stack = {0, len(points) - 1}, [(0, len(points) - 1)]
    while stack:
        a, b = stack.pop()
        (ax, ay), (bx, by) = points[a], points[b]
        dx, dy = bx - ax, by - ay
        length = math.hypot(dx, dy)
        far, at = tolerance, None
        for i in range(a + 1, b):
            x, y = points[i][0] - ax, points[i][1] - ay
            d = abs(x * dy - y * dx) / length if length else math.hypot(x, y)
            if d > far:
                far, at = d, i
        if at:
            keep.add(at)
            stack += [(a, at), (at, b)]
    return [points[i] for i in sorted(keep)]


def encode(points):
    out, last = [], (0, 0)
    for lon, lat in points:
        p = (round(lon * 1e4), round(lat * 1e4))
        if p != last:
            out += [p[0] - last[0], p[1] - last[1]]
        last = p
    return out


roads = {}
for f in query(WSDOT + 'LRSData/MapServer/6', 0.001):
    number = re.match(r'\d+', f['attributes']['StateRouteNumber'] or '')
    if number:
        # Named as the camera list does: "97A" is an alternate route, "395 NSC"
        # the new North Spokane Corridor. Other planned roads are left out.
        kind, detail = f['attributes']['RelRouteType'], f['attributes']['RelRouteQual']
        name = str(int(number[0])) + ('A' if kind == 'AR' else ' NSC' if detail == 'NSC' else '')
        if kind == 'PR' and detail != 'NSC':
            continue
        lines = [encode(p) for p in f['geometry']['paths']]
        roads.setdefault(name, []).extend(x for x in lines if len(x) > 2)

with urllib.request.urlopen(CENSUS, timeout=60) as res:
    archive = zipfile.ZipFile(io.BytesIO(res.read()))
kml = archive.read(next(n for n in archive.namelist() if n.endswith('.kml'))).decode()
washington = next(p for p in re.findall(r'<Placemark.*?</Placemark>', kml, re.S) if '>WA<' in p)
shore = []
for ring in re.findall(r'<coordinates>(.*?)</coordinates>', washington, re.S):
    line = encode(simplify([tuple(map(float, p.split(',')[:2])) for p in ring.split()], 0.0015))
    if len(line) > 6:
        shore.append(line)

outline = query(WSDOT + 'WashingtonState/MapServer/0', 0.004)[0]['geometry']['rings'][0]
border = encode(outline)


def in_state(x, y):
    inside = False
    for (ax, ay), (bx, by) in zip(outline, outline[1:]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            inside = not inside
    return inside


# WSDOT's largest shape is the sea, which the shoreline already leaves out. The rest are
# the Columbia and Lake Washington, so the Census pieces of those are not needed.
major = [f['geometry']['rings'] for f in query(WSDOT + 'MajorShorelinesData/MapServer/0', 0.0015)]
shapes = sorted(major, key=lambda rings: sum(map(len, rings)))[:-1]
for f in query(LAKES, 0.0015, "AREAWATER>=8000000 AND MTFCC IN ('H2030','H2040')", geometry='-124.8,45.5,-116.9,49.0',
               geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects'):
    name, ring = f['attributes']['NAME'] or '', f['geometry']['rings'][0]
    known = not name or re.search('Columbia|Washington|Umatilla|Wallula|Celilo|Roosevelt|Wanapum|Pateros|Slough', name)
    middle = [sum(p[i] for p in ring) / len(ring) for i in (0, 1)]
    if not known and in_state(*middle):
        shapes.append(f['geometry']['rings'])
water = []
for ring in (ring for rings in shapes for ring in rings):
    xs, ys = zip(*ring)
    if max(max(xs) - min(xs), max(ys) - min(ys)) > 0.015:
        water.append(encode(simplify([tuple(p) for p in ring], 0.0008)))
OUT.write_text(json.dumps({'roads': roads, 'shore': shore, 'water': water, 'border': border}, separators=(',', ':')))
print(f'{len(roads)} roads, {len(shore)} shorelines, {len(water)} lake and river outlines, {OUT.stat().st_size} bytes')
