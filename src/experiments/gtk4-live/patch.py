"""Apply only to pristine, checksum-pinned archives in work/gtk4-live."""
from pathlib import Path
import tarfile,shutil
here=Path(__file__).resolve().parent
def replace(s,a,b):
    if s.count(a)!=1:raise ValueError((a,s.count(a)))
    return s.replace(a,b)
def after(s,a,b):
    return replace(s,a,a+'\n'+b)
for name,source,filename in [('pavucontrol','pavucontrol-6.2','mainwindow.cc'),
        ('gnome-power-statistics','gnome-power-manager-50.0','gpm-statistics.c')]:
    d=Path(source)/'src'
    with tarfile.open(source+'.tar.xz') as archive:
        def read(file):
            return archive.extractfile(str(d/file)).read().decode()
        s=read(filename)
        if name=='pavucontrol':
            s=replace(s,'MainWindow::MainWindow(', 'extern "C" void win4_book(GtkWidget*);\nMainWindow::MainWindow(')
            s=after(s,'    notebook = x->get_widget<Gtk::Notebook>("notebook");','''    if (g_str_has_prefix(g_get_language_names()[0], "zh_CN")) {
        auto *book = notebook->gobj();
        auto *label = gtk_notebook_get_tab_label(book, gtk_notebook_get_nth_page(book, 4));
        if (GTK_IS_LABEL(label) && !g_strcmp0(gtk_label_get_text(GTK_LABEL(label)), "Configuration"))
            gtk_label_set_text_with_mnemonic(GTK_LABEL(label), "配置(_C)");
    }
    win4_book(GTK_WIDGET(notebook->gobj()));''')
            marker="  pavucontrol_sources,"
        else:
            s=after(s,'widget = GTK_WIDGET (gtk_builder_get_object (builder, "notebook1"));','\textern void win4_book (GtkWidget *);\n\twin4_book (widget);')
            s=after(s,'gpm_stats_button_update_ui (void)\n{','\tif (!current_device) return;')
            mark='static void\ngpm_stats_device_added_cb ('
            s=replace(s,mark,(here/'empty.c.inc').read_text()+mark)
            s=after(s,'\tg_debug ("added:     %s", object_path);\n\tgpm_stats_add_device (device);','\twin4_devices_changed ();')
            s=after(s,'\tif (g_strcmp0 (current_device, object_path) == 0) {\n\t\tgtk_list_store_clear (list_store_info);','\t\tg_clear_pointer (&current_device, g_free);')
            s=after(s,'\t\tret = gtk_tree_model_iter_next (GTK_TREE_MODEL (list_store_devices), &iter);\n\t};','\twin4_devices_changed ();')
            s=after(s,'\t\tcurrent_device = g_strdup (up_device_get_object_path (device));\n\t}', '\twin4_devices_changed ();')
            s=replace(s,'if (last_device != NULL) {\n\t\tret = gpm_stats_highlight_device (last_device);','if (devices->len && last_device != NULL) {\n\t\tret = gpm_stats_highlight_device (last_device);\n\t\tif (!ret && current_device) ret = gpm_stats_highlight_device (current_device);')
            marker="  gnome_power_statistics_resources,"
        (d/filename).write_text(s)
        (d/'meson.build').write_text(after(read('meson.build'),marker,"  objects: ['track.o','motion.o','fade.o'],\n  link_args: ['-lm'],"))
        for obj in ['track.o','motion.o','fade.o']:shutil.copyfile(obj,d/obj)
p=Path('gnome-tweaks')
p.write_text(after(Path('/usr/bin/gnome-tweaks').read_text(),'    app = GnomeTweaks()', (here/'tweaks.py.inc').read_text()))
p.chmod(0o755)
