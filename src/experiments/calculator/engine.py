"""Build the upstream cross-platform CalcManager. No Windows runtimes or network required."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import tarfile,hashlib,subprocess as sp,json,xml.etree.ElementTree as et
here=Path(__file__).resolve().parent
work=here.parents[2]/'work/calculator'
src=work/'upstream/src/CalcManager'
out=work/'build'
out.mkdir(exist_ok=True,parents=True)
digest='0ecf9723f9b1f249752515702f5f8ccfe14a0df75f779e40ab4ca9fd8ce7b224'
if hashlib.sha256((work/'upstream.tar.gz').read_bytes()).hexdigest()!=digest:
    raise SystemExit('Source archive checksum mismatch')
with tarfile.open(work/'upstream.tar.gz') as tf:
    for m in tf:
        if not m.isfile(): continue
        rel=m.name.split('/',1)[1]
        if not (rel.startswith('src/CalcManager/') or rel in ['src/Calculator/Resources/'+s+'/CEngineStrings.resw' for s in ('en-US','zh-CN')]+['LICENSE','NOTICE.txt']):continue
        p=work/'upstream'/rel
        if tf.extractfile(m).read()!=p.read_bytes():raise SystemExit('Upstream file changed: '+rel)
source=sorted((src/'CEngine').glob('*.cpp'))+sorted((src/'Ratpack').glob('*.cpp'))+[src/(s+'.cpp') for s in ['CalculatorManager','ExpressionCommand','CalculatorHistory']]
strings={'sDecimal':'.','sThousand':',','sGrouping':'3;0'}
for region in ('en-US','zh-CN'):
    for d in et.parse(src.parent/'Calculator/Resources'/region/'CEngineStrings.resw').findall('data'):
        strings[d.get('name')]=d.findtext('value') or ''
def lit(s):return 'L'+json.dumps(s,ensure_ascii=False)
(out/'strings.inc').write_text(''.join('{'+lit(k)+','+lit(v)+'},\n' for k,v in strings.items()))
(out/'pre.hpp').write_text('#include <bits/stdc++.h>\n#include "winerror_cross_platform.h"\n')
def build(p):
    obj=out/(p.stem+'.o')
    if not obj.exists() or p==here/'adapter.cpp' or p.stat().st_mtime>obj.stat().st_mtime:
        sp.run(['g++','-O1','-std=c++20','-DNDEBUG','-I',str(src),'-I',str(out),'-include',str(out/'pre.hpp'),'-c',str(p),'-o',str(obj)],check=True)
    return obj
with ThreadPoolExecutor(5) as pool:objects=list(pool.map(build,source+[here/'adapter.cpp']))
sp.run(['ar','rcs',out/'libwinengine.a',*objects],check=True)
print('CalcManager:',len(objects),'objects,',len(strings),'resources')
