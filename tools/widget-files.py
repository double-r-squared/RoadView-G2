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
FIELDS = ['title', 'text1', 'text2', 'wide1', 'wide2', 'below', 'alerts', 'img1', 'img2', 'img3', 'img4']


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


pictures = [(f'img{i + 1}', 8 + 84 * (i % 2), 40 if i < 2 else 168) for i in range(4)]
# Below is only filled for a single camera, when the second pictures are empty.
card = view([
    ('title', 8, 4, 336, 28), ('text1', 184, 36, 164, 112), ('text2', 184, 164, 164, 112), ('below', 8, 164, 336, 112)], pictures)
expanded = view([
    ('title', 8, 4, 320, 28), ('wide1', 184, 36, 152, 112), ('wide2', 184, 164, 152, 112), ('alerts', 342, 4, 226, 280)], pictures)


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
    'title': 'Sample cameras',
    'text1': 'I-5: Tacoma\nNB: Clear\n44°F',
    'text2': 'I-90: Summit\nEB: Heavy\n29°F',
    'wide1': 'I-5: Tacoma\nNB: Clear\n44°F',
    'wide2': 'I-90: Summit\nEB: Heavy\n29°F',
    'below': '',
    'alerts': 'ALERT: I-90\nChains advised',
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
