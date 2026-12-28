"""Apply the desktop's tab UI changes to the matching original source trees."""
from pathlib import Path
import hashlib,tarfile,shutil
import xml.etree.ElementTree as ET
here=Path(__file__).resolve().parent
packages={
 'gnome-text-editor-51.0':('editor','2b76e6da1506346c54b36ba1a3aeedcd28f4cb7d6a8793d217f209456c92dd4c'),
 'ptyxis-50.1':('ptyxis','73f4b76480644b2840415859a51d20cd7487b0619714f8defcd38212c3ddcffe')}
def style(obj,*classes):
    node=obj.find('style')
    if node is None:node=ET.SubElement(obj,'style')
    for cls in classes:ET.SubElement(node,'class',name=cls)
def prop(obj,name,value):
    x=obj.find(f"./property[@name='{name}']")
    if x is None:x=ET.SubElement(obj,'property',name=name)
    x.text=value
def template(source,editor):
    root=ET.fromstring(source)
    owner={child:parent for parent in root.iter() for child in parent}
    get=lambda name:root.find(f".//object[@id='{name}']")
    bar=get('tab_bar');head=get('header_bar')
    new=get('new_button' if editor else 'new_tab_box')
    for obj in [bar,new]:
        owner[owner[obj]].remove(owner[obj])
    if editor:
        for slot in root.findall(".//object[@class='AdwLayoutSlot']"):
            if slot.find('./property[@name="id"]').text=='tab_bar':owner[owner[slot]].remove(owner[slot])
    title=head.find('./property[@name="title-widget"]' if editor else './child[@type="title"]')
    old=title.find('object')
    title=ET.SubElement(head,'child',{'type':'start'})
    box=ET.SubElement(title,'object',{'class':'GtkBox'})
    prop(new,'valign','center')
    style(box,'win-strip')
    style(head,'win-caption')
    style(bar,'inline','win-tabs')
    prop(bar,'autohide','false')
    prop(bar,'expand-tabs','true')
    prop(bar,'hexpand','false')
    prop(bar,'valign','end')
    style(new,'win-add')
    style(get('tab_view'),'win-documents')
    ET.SubElement(box,'child').append(bar)
    ET.SubElement(box,'child').append(new)
    ET.SubElement(old,'property',{'name':'visible','bind-source':'tab_bar','bind-property':'visible','bind-flags':'sync-create|invert-boolean'})
    handle=ET.SubElement(ET.SubElement(box,'child'),'object',{'class':'GtkWindowHandle'})
    prop(handle,'width-request','18')
    if editor:
        prop(get('open_button_stack'),'visible-child-name','narrow')
    parent=owner[head]
    parent.remove(head)
    top=ET.SubElement(parent,'object',{'class':'GtkBox'})
    prop(top,'orientation','vertical')
    style(top,'win-header')
    ET.SubElement(top,'child').append(head)
    template=root.find('template')
    compact=ET.SubElement(ET.SubElement(template,'child'),'object',{'class':'AdwBreakpoint','id':'win_compact'})
    ET.SubElement(compact,'condition').text='max-width: 522px'
    if editor:
        ET.SubElement(compact,'setter',{'object':'multi_layout','property':'layout-name'}).text='narrow'
    return ET.tostring(root,encoding='unicode')
def replace(text,old,new):
    if text.count(old)!=1:raise SystemExit('Template mismatch at '+old)
    return text.replace(old,new)
for tag,(name,sha) in packages.items():
    f=Path(tag+'.tar.xz')
    if hashlib.sha256(f.read_bytes()).hexdigest()!=sha:raise SystemExit('Source archive changed')
    dest=Path(tag)/'src'
    with tarfile.open(f) as z:
        def base(path):return z.extractfile(str(dest/path)).read().decode()
        def write(path,s):
            p=dest/path
            if not p.exists() or p.read_text()!=s:p.write_text(s)
        ui=name+'-window.ui'
        write(ui,template(base(ui),name=='editor'))
        file=name+'-window.c'
        s=base(file)
        marker='G_DEFINE_FINAL_TYPE ('
        s=replace(s,marker,'#include "win-tabs.inc"\n\n'+marker)
        init='  gtk_widget_init_template (GTK_WIDGET (self));'
        s=replace(s,init,init+'\n  win_tabs_attach (self->tab_view, self->tab_bar);')
        if name=='editor':
            s=replace(s,'#include "win-tabs.inc"','#include "win-tabs.inc"\n#include "overflow.inc"')
            write('overflow.inc',(here/'overflow.inc').read_text())
            s=replace(s,'  win_tabs_attach (self->tab_view, self->tab_bar);','  win_tabs_attach (self->tab_view, self->tab_bar);\n  win_tabs_list (self->tab_view,self->tab_bar);')
        if name=='ptyxis':
            s=replace(s,'visible = !self->single_terminal_mode && n_pages > 1;','visible = !self->single_terminal_mode && n_pages > 0;')
        method='  gtk_widget_class_set_template_from_resource (widget_class, '
        ix=s.index('\n',s.index(method))
        s=s[:ix]+'\n  gtk_widget_class_bind_template_child_full (widget_class, "win_compact", FALSE, 0);'+s[ix:]
        s=replace(s,'  win_tabs_attach (self->tab_view, self->tab_bar);','  win_tabs_attach (self->tab_view, self->tab_bar);\n  win_tabs_layout (GTK_WIDGET (self), self->tab_bar);')
        write(file,s)
        m=base('meson.build')
        marker=' + [build_ident_h],' if name=='editor' else ' + ptyxis_agent_ipc,'
        write('meson.build',replace(m,marker,marker+"""
  link_args: [meson.current_source_dir() / 'win-tabs.o'],
  link_depends: files('win-tabs.o'),"""))
        write('win-tabs.inc',(here/'win-tabs.inc').read_text())
        css=(here/'tabs.css').read_text()
        import json
        write('win-tabs-style.inc',json.dumps(css))
