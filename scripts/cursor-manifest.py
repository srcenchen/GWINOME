"""Read cursor data from a pinned checkout without running the downloaded build scripts."""
import json,tomllib
from pathlib import Path
from xml.etree import ElementTree as ET
root=Path('work/wincursors/theme')
manifest=tomllib.loads((root/'metadata.toml').read_text())['cursors']
ns='http://www.w3.org/2000/svg'
ET.register_namespace('',ns)
ET.register_namespace('xlink','http://www.w3.org/1999/xlink')
data={}
for name,c in manifest.items():
    sources=sorted((root/name).glob('*.svg')) if c.get('animated') else [root/(name+'.svg')]
    x,y=c['x_hotspot']/2,c['y_hotspot']/2
    if name=='left_ptr':x=y=1
    if name=='right_ptr':x,y=31,1
    assert 0<=x<32 and 0<=y<32 and sources
    converted=[]
    for p in sources:
        tree=ET.parse(p).getroot()
        assert tree.tag=='{'+ns+'}svg'
        tree.set('width','32');tree.set('height','32')
        for a in tree.iter():
            assert not a.tag.endswith('script')
            for k,v in a.attrib.items():
                if k.endswith('href'):assert v.startswith('#')
        if c.get('flips'):
            children=list(tree)
            for child in children:tree.remove(child)
            group=ET.SubElement(tree,'{'+ns+'}g',transform='translate(32,0) scale(-1,1)')
            group.extend(children)
        converted.append(ET.tostring(tree,encoding='unicode'))
    aliases=c.get('symlinks',[])+{'move':['all-resize'],'question_arrow':['dnd-ask']}.get(name,[])
    data[name]=dict(aliases=aliases,x=x,y=y,frames=converted,delay=c.get('anim_delay',0))
print(json.dumps(data))
