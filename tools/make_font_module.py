import json
from pathlib import Path

p = Path(__file__).resolve().parent.parent / 'src' / 'assets' / 'font-roboto.json'
d = json.loads(p.read_text(encoding='utf-8'))
print(d['familyName'], d['resolution'], len(d['glyphs']))
print('cyrillic glyphs:', sum(1 for k in d['glyphs'] if '\u0410' <= k <= '\u044f'))
js = ('// Сгенерировано из font-roboto.json (Roboto, Apache License 2.0)\n'
      'export default ' + json.dumps(d, ensure_ascii=False, separators=(',', ':')) + ';\n')
out = p.parent / 'font-data.js'
out.write_text(js, encoding='utf-8')
print('wrote', out, len(js), 'bytes')
