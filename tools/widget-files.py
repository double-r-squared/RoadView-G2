#!/usr/bin/env python3
"""Writes public/widget/: layout, manifest, sample content and icon.

Usage: python3 tools/widget-files.py <first.jpg> <second.jpg>
The two camera pictures are only used in the sample content.
"""
import base64
import io
import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'public' / 'widget'
ENDPOINT = 'https://roadview-proxy.roadview.workers.dev/widget'
INTERVAL = 600  # seconds; see docs/WIDGET.md before lowering it
FIELDS = ['name1', 'name2', 'text1', 'text2', 'below', 'facts1', 'facts2', 'wide1', 'wide2', 'only', 'img1', 'img2', 'img3', 'img4']


def view(texts, images):
    return {
        'containerTotalNum': len(texts) + len(images),
        'textObject': [
            dict(containerID=i + 1, containerName=name, xPosition=x, yPosition=y, width=w, height=h, content='')
            for i, (name, x, y, w, h) in enumerate(texts)],
        'imageObject': [
            dict(containerID=i + 10, containerName=name, xPosition=x, yPosition=y, width=84, height=100)
            for i, (name, x, y) in enumerate(images)],
    }


# Each camera: a line with its name, and under it the picture with text beside it.
TOP = (8, 148)
pictures = [(f'img{i + 1}', 8 + 84 * (i % 2), TOP[i // 2] + 28) for i in range(4)]
# Below and only are for a single camera, when the second camera's boxes are empty.
card = view([
    *((f'name{i + 1}', 8, y, 336, 28) for i, y in enumerate(TOP)),
    *((f'text{i + 1}', 184, y + 28, 164, 112) for i, y in enumerate(TOP)),
    ('below', 8, 148, 336, 112)], pictures)
expanded = view([
    *((f'name{i + 1}', 8, y, 336, 28) for i, y in enumerate(TOP)),
    *((f'facts{i + 1}', 352, y, 216, 28) for i, y in enumerate(TOP)),
    *((f'wide{i + 1}', 184, y + 28, 384, 112) for i, y in enumerate(TOP)),
    ('only', 184, 36, 384, 224)], pictures)


def sample(path):
    image = ImageOps.pad(Image.open(path).convert('L'), (168, 100))
    halves = []
    for left in (0, 84):
        data = io.BytesIO()
        image.crop((left, 0, left + 84, 100)).save(data, 'JPEG', quality=80)
        halves.append(base64.b64encode(data.getvalue()).decode())
    return halves


first, second = sample(sys.argv[1]), sample(sys.argv[2])

# Shown until the first live answer, at most 32 bytes per text.
response = {
    'name1': 'I-5: Tacoma (sample)',
    'name2': 'I-90: Summit (sample)',
    'text1': 'NB: Clear\nSB: Heavy\n44°F',
    'text2': 'EB: Heavy\n29°F · 1 alert',
    'below': '',
    'facts1': '44°F',
    'facts2': '29°F · Wind: 12 mph',
    'wide1': 'No alerts nearby',
    'wide2': 'Chains advised',
    'only': '',
    'img1': first[0],
    'img2': first[1],
    'img3': second[0],
    'img4': second[1],
}
manifest = {
    'layout': 'layout.json',
    'icon': 'icon.png',
    'config': {'cameras': {'type': 'string', 'source': {'localStorage': 'widgetCameras'}, 'required': True}},
    'interval': {'seconds': INTERVAL},
    'data': {
        'interval': INTERVAL,
        'endpoint': ENDPOINT,
        'request': {'method': 'GET', 'url': ENDPOINT, 'query': {'cameras': {'from': 'config.cameras'}}},
        'responseMap': {field: f'$.{field}' for field in FIELDS},
    },
    'defaultData': {'config': {'cameras': '[]'}, 'response': response},
    'bindings': {field: {'from': f'data.{field}'} for field in FIELDS},
}

# The app's pixel icon, in the listing's color.
icon = Image.new('RGBA', (24, 24))
path = re.search(r' d="([^"]+)"', (ROOT / 'assets' / 'logo.svg').read_text())[1]
for x, y, w, h in re.findall(r'M(\d+) (\d+)h(\d+)v(\d+)', path):
    icon.paste((0xF4, 0xF4, 0xF4, 255), (int(x), int(y), int(x) + int(w), int(y) + int(h)))

OUT.mkdir(parents=True, exist_ok=True)
icon.save(OUT / 'icon.png')
for name, content in (('layout', {'card': card, 'expanded': expanded}), ('manifest', manifest)):
    (OUT / f'{name}.json').write_text(json.dumps(content, indent=2, ensure_ascii=False) + '\n')
