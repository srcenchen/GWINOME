"""Wire the indicator into the verified upstream source."""
from pathlib import Path
import tarfile, shutil,hashlib,os
here=Path(__file__).resolve().parent
version=os.getenv('GWINOME_CONTROL_CENTER_VERSION','51.2.1')
checksums={
    '51.2.1':'6dab67eab50ec842ae55c797b180b853b8a8d3f0292cf4325a081fbb5b75ffc1',
    '50.3':'06eebb0fd3056c4d8d78bbd3754c96108f381d70b760da423c5024946944287c',
}
if version not in checksums:raise SystemExit('Unknown control center version')
tag='gnome-control-center-'+version
src=Path(tag)/'shell'
archive=Path(tag+'.tar.xz')
if hashlib.sha256(archive.read_bytes()).hexdigest()!=checksums[version]:
    raise SystemExit('Unrecognized GNOME source')
def patch(name,changes):
    path=src/name
    with tarfile.open(archive) as f:
        s=f.extractfile(str(path)).read().decode()
    for a,b in changes:
        if version=='50.3' and name.endswith('.c'):
            a={'struct _CcPanelList {':'struct _CcPanelList\n{','    AdwBin parent;':'  AdwBin              parent;'}.get(a,a.removeprefix('  '))
        if s.count(a)!=1: raise SystemExit('Source mismatch at '+a)
        s=s.replace(a,b,1)
    if path.read_text()!=s:path.write_text(s)
patch('cc-panel-list.c',[
    ('struct _CcPanelList {','#include "rail-types.h"\n\nstruct _CcPanelList {'),
    ('    AdwBin parent;', '    AdwBin parent;\n    WinNavState nav;'),
    ('static void\ncc_panel_list_class_init', '#include "rail.inc"\n\nstatic void\ncc_panel_list_class_init'),
    ('    object_class->finalize = cc_panel_list_finalize;', '    widget_class->snapshot = win_nav_snapshot;\n    object_class->finalize = cc_panel_list_finalize;'),
    ('    gtk_widget_init_template (GTK_WIDGET (self));', '    gtk_widget_init_template (GTK_WIDGET (self));\n    win_nav_init (self);')])
patch('meson.build',[('         shell_sources,','         shell_sources,\n         link_args : [meson.current_source_dir() / \'indicator.o\'],\n         link_depends : files(\'indicator.o\'),')])
for f in ['rail.inc','rail-types.h']:shutil.copy2(here/f,src/f)
