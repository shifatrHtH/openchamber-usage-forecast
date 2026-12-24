"""Create the same installable ZIP from the same verified release files."""
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent.parent
FILES = (
    'package.json', 'LICENSE', 'README.md', 'CHANGELOG.md', 'SECURITY.md',
    'usage-forecast.png', 'status/index.html', 'status/style.css', 'status/main.js',
    'service/main.js', 'service/reader.js', 'service/forecast.js',
)


def package():
    manifest = json.loads((ROOT / 'package.json').read_bytes())
    version = manifest['version']
    if not re.fullmatch(r'\d+\.\d+\.\d+', version):
        raise ValueError('Expected a stable release version')
    lock = json.loads((ROOT / 'package-lock.json').read_bytes())
    if lock['version'] != version or lock['packages']['']['version'] != version:
        raise ValueError('Manifest and lockfile versions must match')
    name = f'openchamber-usage-forecast-{version}.zip'
    if name not in (ROOT / 'README.md').read_text(encoding='utf-8'):
        raise ValueError('Update the README download link')
    buffer = BytesIO()
    with ZipFile(buffer, 'w') as archive:
        for filename in FILES:
            path = ROOT / filename
            if path.resolve() != path or not path.is_file() or not path.stat().st_size:
                raise ValueError(f'Missing, empty, or linked file: {filename}')
            entry = ZipInfo(filename, (1980, 1, 1, 0, 0, 0))
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            archive.writestr(entry, path.read_bytes())
    data = buffer.getvalue()
    with ZipFile(BytesIO(data)) as archive:
        if tuple(archive.namelist()) != FILES or archive.testzip() is not None:
            raise ValueError('Release archive failed verification')
    directory = ROOT / 'dist'
    if directory.resolve() != directory:
        raise ValueError('Expected a local dist directory')
    directory.mkdir(exist_ok=True)
    checksum = f'{sha256(data).hexdigest()}  {name}\n'
    for file, contents in [(name, data), (name + '.sha256', checksum.encode('ascii'))]:
        dest = directory / file
        if dest.is_symlink():
            raise ValueError('Refusing a linked output')
        dest.write_bytes(contents)
    print(checksum.strip())


if __name__ == '__main__':
    package()
