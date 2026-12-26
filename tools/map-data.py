#!/usr/bin/env python3
"""Rebuilds the state maps in src/map: highways (WSDOT, Caltrans, or the Census for the
other states), large lakes and the shoreline (Census), and the border including the sea.

Run: python3 tools/map-data.py [washington] [california] [iowa] [illinois] [kentucky] [new-mexico]
The Census roads need ogr2ogr (GDAL).
Coordinates are whole ten-thousandths of a degree; each line starts at a point
and continues with differences.
"""
import io, json, math, pathlib, re, subprocess, sys, tempfile, urllib.parse, urllib.request, zipfile

WSDOT = 'https://data.wsdot.wa.gov/arcgis/rest/services/Shared/'
CENSUS = 'https://www2.census.gov/geo/tiger/GENZ2023/kml/cb_2023_us_state_500k.zip'
LAKES = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Hydro/MapServer/1'
CALTRANS = 'https://caltrans-gis.dot.ca.gov/arcgis/rest/services/CHhighway/SHN_Odometer/FeatureServer/0'
STATES = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/0'
ROADS = 'https://www2.census.gov/geo/tiger/TIGER2023/PRISECROADS/tl_2023_{0}_prisecroads.zip'
OUT = pathlib.Path(__file__).parent.parent / 'src/map'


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


def joined(paths):
    # Puts together pieces that meet, within about 100 m.
    near = lambda a, b: math.hypot(a[0] - b[0], a[1] - b[1]) < 0.001
    rest, out = [list(map(tuple, p)) for p in paths], []
    while rest:
        line = rest.pop()
        grown = True
        while grown:
            grown = False
            for i, p in enumerate(rest):
                if near(line[-1], p[0]): line = line + p[1:]
                elif near(line[0], p[-1]): line = p[:-1] + line
                elif near(line[-1], p[-1]): line = line + p[-2::-1]
                elif near(line[0], p[0]): line = p[:0:-1] + line
                else: continue
                del rest[i]
                grown = True
                break
        out.append(line)
    return out


def shoreline(state, tolerance):
    with urllib.request.urlopen(CENSUS, timeout=60) as res:
        archive = zipfile.ZipFile(io.BytesIO(res.read()))
    kml = archive.read(next(n for n in archive.namelist() if n.endswith('.kml'))).decode()
    land = next(p for p in re.findall(r'<Placemark.*?</Placemark>', kml, re.S) if f'>{state}<' in p)
    shore = []
    for ring in re.findall(r'<coordinates>(.*?)</coordinates>', land, re.S):
        line = encode(simplify([tuple(map(float, p.split(',')[:2])) for p in ring.split()], tolerance))
        if len(line) > 6:
            shore.append(line)
    return shore


def inside(outline, x, y):
    found = False
    for (ax, ay), (bx, by) in zip(outline, outline[1:]):
        if (ay > y) != (by > y) and x < (bx - ax) * (y - ay) / (by - ay) + ax:
            found = not found
    return found


def outlines(shapes, smallest, tolerance):
    water = []
    for ring in (ring for rings in shapes for ring in rings):
        xs, ys = zip(*ring)
        if max(max(xs) - min(xs), max(ys) - min(ys)) > smallest:
            water.append(encode(simplify([tuple(p) for p in ring], tolerance)))
    return water


def save(name, roads, shore, water, border):
    path = OUT / f'{name}.json'
    path.write_text(json.dumps({'roads': roads, 'shore': shore, 'water': water, 'border': border}, separators=(',', ':')))
    print(f'{name}: {len(roads)} roads, {len(shore)} shorelines, {len(water)} lake and river outlines, {path.stat().st_size} bytes')


def washington():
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

    outline = query(WSDOT + 'WashingtonState/MapServer/0', 0.004)[0]['geometry']['rings'][0]
    # WSDOT's largest shape is the sea, which the shoreline already leaves out. The rest are
    # the Columbia and Lake Washington, so the Census pieces of those are not needed.
    major = [f['geometry']['rings'] for f in query(WSDOT + 'MajorShorelinesData/MapServer/0', 0.0015)]
    shapes = sorted(major, key=lambda rings: sum(map(len, rings)))[:-1]
    for f in query(LAKES, 0.0015, "AREAWATER>=8000000 AND MTFCC IN ('H2030','H2040')", geometry='-124.8,45.5,-116.9,49.0',
                   geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects'):
        name, ring = f['attributes']['NAME'] or '', f['geometry']['rings'][0]
        known = not name or re.search('Columbia|Washington|Umatilla|Wallula|Celilo|Roosevelt|Wanapum|Pateros|Slough', name)
        middle = [sum(p[i] for p in ring) / len(ring) for i in (0, 1)]
        if not known and inside(outline, *middle):
            shapes.append(f['geometry']['rings'])
    save('washington', roads, shoreline('WA', 0.0015), outlines(shapes, 0.015, 0.0008), encode(outline))


def california():
    roads = {}
    # Alignment R is one direction, which stands for the whole road.
    for f in query(CALTRANS, 0.0005, "Alignment='R'"):
        roads.setdefault(str(int(f['attributes']['RouteNum'])), []).extend(f['geometry']['paths'])
    roads = {name: [encode(simplify(p, 0.0035)) for p in joined(paths)] for name, paths in sorted(roads.items(), key=lambda r: int(r[0]))}
    outline = max(query(STATES, 0.004, "STATE='06'")[0]['geometry']['rings'], key=len)
    lakes = query(LAKES, 0.002, "AREAWATER>=25000000 AND MTFCC IN ('H2030','H2040')", geometry='-124.5,32.5,-114.1,42.1',
                  geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects')
    shapes = [f['geometry']['rings'] for f in lakes
              if inside(outline, *(sum(p[i] for p in f['geometry']['rings'][0]) / len(f['geometry']['rings'][0]) for i in (0, 1)))]
    save('california', roads, shoreline('CA', 0.003), outlines(shapes, 0.03, 0.0015), encode(outline))


def census(name, code, fips, box, keep=()):
    # Any state: interstates, US highways, and state highways of 30 miles or more or in
    # `keep`, named as on the camera lists: "I-80", "US 30", "IA 9", "US 41A".
    with tempfile.TemporaryDirectory() as folder:
        archive, out = pathlib.Path(folder, 'roads.zip'), pathlib.Path(folder, 'roads.json')
        with urllib.request.urlopen(ROADS.format(fips), timeout=120) as res:
            archive.write_bytes(res.read())
        subprocess.run(['ogr2ogr', '-f', 'GeoJSON', '-t_srs', 'EPSG:4326', '-lco', 'COORDINATE_PRECISION=5', '-where', "RTTYP IN ('I','U','S')",
                        str(out), f'/vsizip/{archive}'], check=True)
        features = json.loads(out.read_text())['features']
    pieces = {}
    for f in features:
        found = re.match(r'(?:[NSEW] )?(I-|US Hwy|State (?:Hwy|Rte|Rd)) ?(\d+)( Alt)?(?: [NSEW])?$', f['properties']['FULLNAME'] or '')
        if found:
            kind = {'I': 'I-', 'U': 'US '}.get(found[1][0], f'{code} ')
            geometry = f['geometry']
            paths = [geometry['coordinates']] if geometry['type'] == 'LineString' else geometry['coordinates']
            pieces.setdefault(f"{kind}{found[2]}{'A' if found[3] else ''}", []).extend(simplify(p, 0.0005) for p in paths)
    roads = {}
    for road, paths in sorted(pieces.items()):
        # The two directions are drawn once: pieces whose points are all beside a longer one go.
        kept, near = [], set()
        for p in sorted(joined(paths), key=lambda p: -sum(math.dist(a, b) for a, b in zip(p, p[1:]))):
            dense = [(a[0] + (b[0] - a[0]) * t / n, a[1] + (b[1] - a[1]) * t / n) for a, b in zip(p, p[1:])
                     for n in [max(1, int(math.dist(a, b) / 0.002))] for t in range(n + 1)]
            cell = lambda q: (round(q[0] / 0.004), round(q[1] / 0.004))
            if sum(cell(q) in near for q in dense) < 0.7 * len(dense):
                kept.append(p)
            near |= {(x + i, y + j) for x, y in map(cell, dense) for i in (-1, 0, 1) for j in (-1, 0, 1)}
        miles = sum(math.dist(a, b) for p in kept for a, b in zip(p, p[1:])) * 60
        if road.startswith(f'{code} ') and miles < 30 and road not in keep:
            continue
        lines = [encode(simplify(p, 0.0035)) for p in kept]
        roads[road] = [line for line in lines if len(line) > 2 and max(map(abs, line[2:])) > 20]
    outline = max(query(STATES, 0.004, f"STATE='{fips}'")[0]['geometry']['rings'], key=len)
    lakes = query(LAKES, 0.002, "AREAWATER>=12000000 AND MTFCC IN ('H2030','H2040')", geometry=box,
                  geometryType='esriGeometryEnvelope', inSR=4326, spatialRel='esriSpatialRelIntersects')
    # The shoreline leaves out Lake Michigan, which the border includes.
    shore = shoreline(code, 0.003)
    land = [[(sum(line[0:i + 1:2]) / 1e4, sum(line[1:i + 2:2]) / 1e4) for i in range(0, len(line), 2)] for line in shore]
    shapes = [f['geometry']['rings'] for f in lakes
              if any(inside(ring, *(sum(p[i] for p in f['geometry']['rings'][0]) / len(f['geometry']['rings'][0]) for i in (0, 1))) for ring in land)]
    save(name, roads, shore, outlines(shapes, 0.03, 0.0015), encode(outline))


BUILDERS = {
    'washington': washington,
    'california': california,
    'iowa': lambda: census('iowa', 'IA', '19', '-96.7,40.3,-90.1,43.6'),
    'illinois': lambda: census('illinois', 'IL', '17', '-91.6,36.9,-87.0,42.6'),
    'kentucky': lambda: census('kentucky', 'KY', '21', '-89.6,36.4,-81.9,39.2', {'KY 841', 'KY 446', 'KY 461', 'KY 911', 'KY 22'}),
    'new-mexico': lambda: census('new-mexico', 'NM', '35', '-109.1,31.3,-103.0,37.0', {'NM 45', 'NM 423', 'NM 448', 'NM 528', 'NM 500'}),
}
for state in sys.argv[1:] or BUILDERS:
    BUILDERS[state]()
