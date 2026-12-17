"""scripts/firmware_pages.py: the list the update page reads."""
import json, struct, sys, tempfile, unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / 'scripts'))
import firmware_pages  # noqa: E402


def uf2(start: int, payload: bytes) -> bytes:
    out = b''
    for i in range(0, len(payload), 256):
        chunk = payload[i:i + 256]
        head = struct.pack('<8I', 0x0a324655, 0x9e5d5157, 0x2000, start + i, len(chunk), i // 256, (len(payload) + 255) // 256, 0xada52840)
        out += head + chunk.ljust(476, b'\0') + struct.pack('<I', 0x0ab16f30)
    return out


class FirmwarePagesTests(unittest.TestCase):
    def test_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist, site = Path(tmp, 'dist'), Path(tmp, 'site')
            dist.mkdir()
            (dist / 'kb-right-cen.uf2').write_bytes(uf2(0x27000, b'x' * 300 + b'side=right;version=v1;compat=1\0'))
            (dist / 'kb-left-per.uf2').write_bytes(uf2(0x27000, b'side=left;version=v1;compat=1\0'))
            (dist / 'kb-settings-reset.uf2').write_bytes(uf2(0x27000, b'nothing'))
            (dist / 'other.uf2').write_bytes(uf2(0x27000, b'nothing'))
            m = firmware_pages.main(dist, site, 'v1', 'kb')
            self.assertEqual(m['product'], 'kb')
            by = {f['artifact']: f for f in m['files']}
            self.assertEqual(set(by), {'kb-right-cen', 'kb-left-per', 'kb-settings-reset'})
            self.assertEqual((by['kb-right-cen']['side'], by['kb-right-cen']['role']), ('right', 'central'))
            self.assertEqual((by['kb-left-per']['side'], by['kb-left-per']['role']), ('left', 'peripheral'))
            self.assertEqual(by['kb-settings-reset']['kind'], 'settings-reset')
            self.assertEqual(by['kb-right-cen']['start'], '0x27000')
            self.assertTrue((site / 'v1' / 'kb-right-cen-v1.uf2').exists())
            self.assertEqual(json.loads((site / 'firmware.json').read_text())['tag'], 'v1')

    def test_unibody(self):
        with tempfile.TemporaryDirectory() as tmp:
            dist = Path(tmp, 'dist'); dist.mkdir()
            (dist / 'kb.uf2').write_bytes(uf2(0x26000, b'side=unibody;version=v2;compat=1\0'))
            f = firmware_pages.main(dist, Path(tmp, 'site'), 'v2', 'kb')['files'][0]
            self.assertEqual((f['side'], f['role'], f['start']), ('unibody', None, '0x26000'))


if __name__ == '__main__':
    unittest.main()
