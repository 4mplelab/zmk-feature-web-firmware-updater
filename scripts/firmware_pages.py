#!/usr/bin/env python3
"""Lay out a release's firmware for the update page: firmware.json and the .uf2 files, for GitHub Pages (or any
static site with CORS). The update page reads the keyboard's update source and fetches <site>/firmware.json.

  python3 firmware_pages.py <dist> <site> <tag> <product> [<licenses file>]

dist: the .uf2 files of the build (e.g. ZMK's build-user-config artifact). site: the folder to publish.
product: the keyboard's name, the same as its firmware reports (CONFIG_ZMK_WEB_FIRMWARE_UPDATER_PRODUCT, else the shield name
without _left/_right); the page refuses a list for another product.

Each .uf2 goes to <site>/<tag>/<name>-<tag>.uf2. Its entry says:
  side   from the info text zmk-feature-web-firmware-updater compiles in ("side=left;version=…"); a build without the module
         (e.g. a settings reset) has none and is listed as kind "settings-reset" when its name says so, else skipped
  role   central / peripheral when the artifact name has -cen / -central or -per / -peripheral, else null
  start  the UF2's first address: 0x26000 = S140 6.1.1, 0x27000 = 7.3.0 (the page checks the SoftDevice)
"""
import datetime, hashlib, json, re, shutil, struct, sys
from pathlib import Path

HALF = re.compile(rb'side=(left|right|unibody);version=([^;\x00]{1,64});compat=\d+')


def image(data: bytes) -> tuple[int, bytes]:
    blocks = []
    for i in range(0, len(data), 512):
        flags, addr, size = struct.unpack_from('<III', data, i + 8)
        if not flags & 1:
            blocks.append((addr, data[i + 32:i + 32 + size]))
    start = min(a for a, _ in blocks)
    return start, b''.join(b for _, b in sorted(blocks))


def role_of(name: str):
    if re.search(r'-(cen|central)(-|$)', name):
        return 'central'
    if re.search(r'-(per|peripheral)(-|$)', name):
        return 'peripheral'
    return None


def main(dist: Path, site: Path, tag: str, product: str, licenses: str | None = None) -> dict:
    (site / tag).mkdir(parents=True, exist_ok=True)
    files = []
    for uf2 in sorted(dist.glob('*.uf2')):
        data = uf2.read_bytes()
        start, body = image(data)
        half = HALF.search(body)
        base = uf2.stem
        if half:
            kind, side = 'keyboard', half.group(1).decode()
        elif 'settings-reset' in base or 'settings_reset' in base:
            kind, side = 'settings-reset', None
        else:
            print(f'skipped {uf2.name}: no zmk-feature-web-firmware-updater info in it', file=sys.stderr)
            continue
        entry = {
            'artifact': base,
            'kind': kind,
            'side': side,
            'role': role_of(base) if kind == 'keyboard' else None,
            'path': f'{tag}/{base}-{tag}.uf2',
            'size': len(data),
            'sha256': hashlib.sha256(data).hexdigest(),
            'start': f'0x{start:x}',
        }
        shutil.copyfile(uf2, site / entry['path'])
        files.append(entry)
    if not any(f['kind'] == 'keyboard' for f in files):
        sys.exit(f'no firmware with zmk-feature-web-firmware-updater in {dist}')
    manifest = {
        'product': product,
        'tag': tag,
        'published': datetime.datetime.now(datetime.timezone.utc).isoformat(timespec='seconds'),
        'files': files,
    }
    if licenses:
        shutil.copyfile(licenses, site / Path(licenses).name)
        manifest['licenses'] = Path(licenses).name
    (site / 'firmware.json').write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + '\n')
    return manifest


if __name__ == '__main__':
    if len(sys.argv) not in (5, 6):
        sys.exit(__doc__)
    print(json.dumps(main(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3], sys.argv[4], *sys.argv[5:]), ensure_ascii=False, indent=1))
