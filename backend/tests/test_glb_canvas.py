import base64
import re
import struct

from app.services.glb_canvas import bind
from app.services.stl_colors import convert


def test_preview_is_paired_with_exact_export_and_replaces_wrong_canvas():
    facet = struct.pack('<12fH', 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0)
    glb, _, _ = convert(bytes(80) + struct.pack('<I', 1) + facet, 2)
    model = {'filename': 'ship.glb', 'bytes': glb}
    old = {'filename': 'ship-3d.html', 'bytes': b'<html>gray OBJ</html>'}
    unrelated = {'filename': 'notes.html', 'bytes': b'<html>Notes</html>'}
    result = bind([model, old, unrelated])
    assert len(result) == 3 and result[0] == model and result[2] == unrelated
    canvas = result[1]
    assert canvas['canvas'] and canvas['filename'] == old['filename']
    payload = re.search(rb'<script id="model" type="text/plain">([^<]+)</script>', canvas['bytes'])
    assert base64.b64decode(payload[1]) == glb
    assert bind([model])[1]['filename'] == old['filename']
    assert bind([{'filename': 'invalid.glb', 'bytes': b'broken'}]) == [
        {'filename': 'invalid.glb', 'bytes': b'broken'}]
