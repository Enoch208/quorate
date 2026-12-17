"""Rebuild the public download from the same three files used in the browser."""
import csv
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
DATA = HERE.parents[1] / 'apps/web/public/evidence-data'
RECORDS = [json.loads((DATA / f'{game}.json').read_bytes()) for game in ('B', 'A', 'A0')]


def table(key, fields):
    data = StringIO()
    writer = csv.DictWriter(data, fieldnames=['fixture', *fields.split()], lineterminator='\n')
    writer.writeheader()
    for record in RECORDS:
        for row in record[key]:
            writer.writerow(dict(row, fixture=record['game']))
    return data.getvalue().encode()


items = {
    'observations.csv': table('observations', 'ref from to kind amount fee status sender receiver verified'),
    'balances.csv': table('balances', 'phase player player_test_ckb venue_test_ckb in_flight_test_ckb'),
    **{file.name: file.read_bytes() for game in ('B', 'A', 'A0')
       for file in [DATA / (game + '.json'), DATA / (game + '.audit.json')]},
    'verify.mjs': (HERE / 'verify.mjs').read_bytes(),
    'README.md': (HERE / 'README.md').read_bytes(),
    'check.py': (HERE / 'check.py').read_bytes(),
}
with TemporaryDirectory() as tmp:
    for name, contents in items.items():
        (Path(tmp) / name).write_bytes(contents)
    subprocess.run(['node', 'verify.mjs'], cwd=tmp, check=True)
    subprocess.run([sys.executable, '-I', 'check.py'], cwd=tmp, check=True)
with ZipFile(DATA / 'Quorate-check.zip', 'w') as z:
    for name, contents in items.items():
        z.writestr(ZipInfo('Quorate-check/' + name, (2026, 12, 17, 0, 0, 0)), contents)
