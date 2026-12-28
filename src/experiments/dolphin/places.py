from pathlib import Path
import os,subprocess,xml.etree.ElementTree as E
home=Path.home()
p=home/'.local/share/user-places.xbel'
if p.exists():tree=E.parse(p);root=tree.getroot()
else:root=E.Element('xbel');tree=E.ElementTree(root)
ns='http://www.freedesktop.org/standards/desktop-bookmarks'
E.register_namespace('bookmark',ns)
def child(e,n,**args):
 x=e.find(n)
 return E.SubElement(e,n,**args) if x is None else x
meta=child(child(root,'info'),'metadata',owner='http://www.kde.org')
child(meta,'kde_places_version').text='4'
for name in ('Devices','RemovableDevices'):
 child(meta,'GroupState-'+name+'-IsHidden').text='true'
child(meta,'withBaloo').text='true'
def add(url,title,icon):
 if any(m.get('href')==url for m in root.findall('bookmark')):return
 mark=E.SubElement(root,'bookmark',href=url)
 E.SubElement(mark,'title').text=title
 info=E.SubElement(mark,'info')
 E.SubElement(E.SubElement(info,'metadata',owner='http://freedesktop.org'),'{'+ns+'}icon',name=icon)
 km=E.SubElement(info,'metadata',owner='http://www.kde.org')
 E.SubElement(km,'ID').text='1798293488/'+str(len(root.findall('bookmark'))+13)
 E.SubElement(km,'isSystemItem').text='true'
add(home.as_uri(),'Home','user-home')
for name,icon in [('Desktop','user-desktop'),('Downloads','folder-downloads'),('Documents','folder-documents'),('Pictures','folder-pictures'),('Music','folder-music'),('Videos','folder-videos')]:
 path=Path(subprocess.check_output(['xdg-user-dir','DOWNLOAD' if name=='Downloads' else name.upper()],text=True).strip())
 if path.is_dir():add(path.as_uri(),name,icon)
add('remote:/','Network','folder-network')
add('trash:/','Trash','user-trash')
E.indent(tree)
tree.write(p,encoding='utf-8',xml_declaration=True)
