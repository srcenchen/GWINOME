"""Build searchable Unicode data and a static resource from the local dictionaries.
Requires the icons.json in @iconify-json/fluent-emoji-flat 1.2.6, ICU and IBus."""
import collections,gi,json,re,subprocess,sys,unicodedata,tempfile
from pathlib import Path
gi.require_version('IBus','1.0')
import cairo
gi.require_version('Rsvg','2.0')
gi.require_version('Gdk','4.0')
from gi.repository import IBus,Rsvg,Gdk

def render_art(source):
    # Render the maximum 2x home-page size at build time. Keep the original
    # vectors in the bundle for displays with a higher native pixel ratio.
    side=82
    viewport=Rsvg.Rectangle()
    viewport.width=viewport.height=side
    surface=cairo.ImageSurface(cairo.FORMAT_ARGB32,side,side)
    doc=Rsvg.Handle.new_from_data(source.read_bytes())
    doc.render_document(cairo.Context(surface),viewport)
    picture=Gdk.pixbuf_get_from_surface(surface,0,0,side,side)
    assert picture.get_rowstride()==side*4
    source.with_suffix('.rgba').write_bytes(picture.read_pixel_bytes().get_data())


base=Path(__file__).resolve().parent
art=json.loads(Path(sys.argv[1]).read_text())
assert art['prefix']=='fluent-emoji-flat' and art['width']==32
icons=art['icons']
def data(locale):
    return IBus.EmojiData.load('/usr/share/ibus/dicts/emoji-'+locale+'.dict')
def uid(s):
    return s.replace('\ufe0f','')
def slug(s):
    ascii=unicodedata.normalize('NFKD',s.lower()).encode('ascii','ignore').decode()
    return re.sub('[^a-z0-9]+','-',ascii.replace(' skin tone','').replace('’','').replace("'","")).strip('-')
def write_svg(d,glyph,name):
    if name in icons: body=icons[name]['body']
    elif name in art['aliases']:
        info=art['aliases'][name]
        body=icons[info['parent']]['body']
        if info.get('hFlip'):body='<g transform="translate(32 0) scale(-1 1)">'+body+'</g>'
    else:return ''
    assert not re.search(r'(?i)script|href(?!="#)|entity|<image|<foreignObject|url\((?!#)',body)
    k='-'.join('%x'%ord(c) for c in uid(glyph))
    (d/(k+'.svg')).write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">{body}</svg>')
    return k
groups=['Smileys & Emotion','People & Body','Animals & Nature','Food & Drink','Travel & Places','Activities','Objects','Symbols','Flags','Component','']
zh={uid(e.get_emoji()):e for e in data('zh')}
tone=re.compile('[\U0001f3fb-\U0001f3ff]')
items={}
entry=[]
missing=[]
extras={'😂':'笑哭 笑死 哈哈哈 lol','😭':'大哭 难过 眼泪','🥹':'感动','❤':'红心 爱心 爱 love','👍':'点赞 赞 同意 好 可以 厉害 棒 good ok','👋':'再见 拜拜 你好 hello','🥰':'喜欢 爱你','🙏':'谢谢 拜托 感谢 thanks','🤣':'笑哭 笑死','🌞':'早安 早上好','🌙':'晚安','🥳':'生日快乐 祝贺 恭喜','🎉':'庆祝 恭喜 生日快乐','👀':'看看 围观','🙂':'微笑 呵呵','🔥':'火 热门','😘':'亲亲','👌':'好的 好 ok','🐶':'狗狗 汪','🐱':'猫猫 喵','😊':'微笑 开心 害羞','🌻':'向日葵'}
alias={'🤗':'hugging-face','😡':'pouting-face','😵':'knocked-out-face','❤':'red-heart','☺':'smiling-face','☹':'frowning-face','☀':'sun','☕':'hot-beverage','™':'trade-mark','*⃣':'keycap-asterisk','#⃣':'keycap-hash'}
with tempfile.TemporaryDirectory() as td:
    d=Path(td)
    for e in data('en'):
        g=e.get_emoji()
        u=uid(g)
        i=groups.index(e.get_category())
        if not u or (i==10 and (len(g)>2 or any(unicodedata.category(x)[0] in 'CZ' for x in g))):continue
        if u in items:continue
        z=zh.get(u)
        name=e.get_description()
        title=z.get_description() if z and z.get_description() else name
        k=write_svg(d,g,alias.get(u,slug(name))) if i!=10 else ''
        if tone.search(u):
            parent=items.get(tone.sub('',u))
            if parent and len(tone.findall(u))==1:
                parent[5].append([g,k,title])
            continue
        if not k and i not in (8,10):missing.append((g,name))
        words=list(dict.fromkeys([title,extras.get(u,''),name,*((z.get_annotations() or []) if z else []),*(e.get_annotations() or [])]))
        words=' '.join(words).replace('\n',' ').replace('\t',' ')
        item=[g,k,title,i,words,[]]
        items[u]=item;entry.append(item)
    for sym in '⌘⌥⇧⌃⎋⇥↹⌫⌦↩↵⏎␣⊞⇪⌨⌫⇤⌧⌖⌁⌀℃℉¥￥₿€￡₩‰ΩαβγδεζηθικλμνξοπρςστυφχψωΣΔΦΨΓΠΛΘ∞≠≈≡≤≥±÷×∑√∫∂∇∈∉∩∪⊆⇒⇔↔←→↑↓↗↘↖↙↕✔✕✓√✗☑☐●○■□▪◆◇★☆✦✧※△▲▼▽『』「」【】《》〈〉〔〕（）…—':
        if sym in items: continue
        title=unicodedata.name(sym,'').lower()
        keys='键盘 按键 快捷键' if sym in '⌘⌥⇧⌃⎋⇥↹⌫⌦↩↵⏎␣⊞⇪⌨' else '数学 符号'
        item=[sym,'',title,10,keys+' '+title,[]];items[sym]=item;entry.append(item)
    lines='\n'.join('|'.join(re.findall('[一-鿿]+',x[4])) for x in entry)+'\n'
    translit=subprocess.check_output(['uconv','-x','Han-Latin; Latin-ASCII; Lower'],input=lines,text=True)
    assert len(translit.splitlines())==len(entry)
    for row,py in zip(entry,translit.splitlines()):
        row[4]+=' '+py.replace(' ','').replace('|',' ')
    (base/'symbols.json').write_text(json.dumps(entry,ensure_ascii=False,separators=(',',':')))
    xml='<gresources><gresource prefix="/local/winbar/fluent">'+''.join(f'<file compressed="true">{p.name}</file>' for p in sorted(d.glob('*.svg')))+'</gresource></gresources>'
    for path in d.glob('*.svg'):render_art(path)
    rgba='<gresource prefix="/local/winbar/art">'+''.join(f'<file compressed="true">{p.name}</file>' for p in sorted(d.glob('*.rgba')))+'</gresource>'
    (d/'art.xml').write_text(xml.replace('</gresources>',rgba+'</gresources>'))
    subprocess.run(['glib-compile-resources','art.xml','--target='+str(base.parents[1]/'extensions/taskbar/express.gresource.new')],cwd=d,check=True)
    (base.parents[1]/'extensions/taskbar/express.gresource.new').replace(base.parents[1]/'extensions/taskbar/express.gresource')
    print(len(entry),'entries',len(list(d.glob('*.svg'))),'resources',sum(bool(e[1]) for e in entry),'base',sum(len(e[5]) for e in entry),'tones')
    print(collections.Counter(e[3] for e in entry),len(missing),'missing',missing[:20])
