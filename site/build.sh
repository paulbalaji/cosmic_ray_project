#!/bin/sh
set -eu
cd "$(dirname "$0")"
mkdir -p dist
install -m 644 index.html site.css site.js share.js favicon.svg mark.svg preview.png _headers dist/
python3 - <<'PY'
import json, re
from datetime import datetime
from pathlib import Path

events = []
source = Path('../alta/output/textfilescombined.txt').read_text(encoding='ascii').rstrip('\x1a')
for line in source.splitlines():
    fields = list(map(int, re.findall(r'\d+', line)))
    date = datetime(*fields[:6])
    if not events:
        start = date
    north, east, west = fields[6:]
    elapsed = int((date - start).total_seconds())
    assert not events or elapsed >= events[-1][0]
    assert 0 < north + east + west and 0 <= min(north,east,west) <= max(north,east,west) <= 2047
    events.append([elapsed, north, east, west])

assert len(events) == 3007 and events[-1][0] == 273472
Path('dist/events.json').write_text(json.dumps(dict(start=start.isoformat(),events=events),separators=(',',':')))
PY
