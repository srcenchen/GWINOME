"""Layer the settings dashboard on top of the existing navigation patch."""
from pathlib import Path
import json,shutil,os
src=Path(__file__).resolve().parent
version=os.getenv('GWINOME_CONTROL_CENTER_VERSION','51.2.1')
if version not in ('50.3','51.2.1'):raise SystemExit('Unknown control center version')
d=Path('gnome-control-center-'+version)/'shell'
import tarfile
with tarfile.open(str(d.parent)+".tar.xz") as archive:
    a=d/"cc-application.c"
    a.write_bytes(archive.extractfile(str(a)).read())
    w=d/"cc-window.c"
    w.write_bytes(archive.extractfile(str(w)).read())
def patch(name,updates):
    p=d/name
    s=p.read_text()
    for a,b in updates:
        if version=='50.3' and name.endswith('.c'):
            if a=='struct _CcWindow {':
                a='struct _CcWindow\n{'
            elif 'previous_list_view = view;' in a:
                a='      self->previous_list_view = view;\n      CC_RETURN (TRUE);'
            elif 'Move focus to the newly loaded panel' in a:
                a='  /* Don\'t activate the panel list in single panel mode. */'
                b='  home_external (self, start_id);\n'+a
            elif 'g_action_map_add_action_entries (G_ACTION_MAP (self), cc_app_actions,' in a:
                a='  g_action_map_add_action_entries (G_ACTION_MAP (self),\n                                   cc_app_actions,'
            elif '// Compare keywords' in a:
                a='    // Compare keywords'
            else:
                a=a.removeprefix('  ')
        if s.count(a)!=1:raise SystemExit('Mismatched source '+a)
        s=s.replace(a,b)
    p.write_text(s)
patch('cc-panel-list.c',[('static void\ncc_panel_list_class_init','''GtkListBox *cc_build_home_list (CcPanelList *list);
GtkListBox *
cc_build_home_list (CcPanelList *list)
{
    GtkListBox *box = GTK_LIST_BOX (list->main_listbox);
    g_signal_handlers_disconnect_by_func (box, G_CALLBACK (row_activated_cb), list);
    gtk_list_box_set_sort_func (box, NULL, NULL, NULL);
    gtk_list_box_set_header_func (box, NULL, NULL, NULL);
    return box;
}

static void
cc_panel_list_class_init''')])
patch('cc-window.c',[
('struct _CcWindow {','#include <stdbool.h>\n#include "hub.h"\nstruct _CcWindow {\n    /* instance parent must stay first */'),
('    AdwApplicationWindow parent;', '    AdwApplicationWindow parent;\n    WinHome hub;'),
('    self->single_panel_mode = TRUE;','    if (self->hub.ready) {\n        self->hub.ready = FALSE;\n        self->hub.columns = NULL;\n        gtk_stack_set_visible_child_name (self->hub.body,"detail");\n    }\n    self->single_panel_mode = TRUE;'),
('    if (!self->single_panel_mode && add_to_history)', '    if (!self->hub.ready && !self->single_panel_mode && add_to_history)'),
('        self->previous_list_view = view;\n        CC_RETURN (TRUE);','        self->previous_list_view = view;\n        home_external (self, start_id);\n        CC_RETURN (TRUE);'),
('    /* Move focus to the newly loaded panel', '    home_external (self, start_id);\n\n    /* Move focus to the newly loaded panel'),
('    if (g_queue_get_length (self->previous_panels) == 0)', '    if (self->hub.ready) { home_back (self); return; }\n    if (g_queue_get_length (self->previous_panels) == 0)'),
('    id = g_settings_get_string (self->settings, "last-panel");','''    if (!self->single_panel_mode && !self->hub.disposing) {
        home_attach (self);
        return;
    }
    if (self->hub.disposing) return;
    id = g_settings_get_string (self->settings, "last-panel");'''),
('    g_idle_add_once ((GSourceOnceFunc) maybe_load_last_panel, self);','    g_idle_add_full (G_PRIORITY_DEFAULT_IDLE, hub_begin, g_object_ref (self), g_object_unref);'),
('static void\ncc_window_constructed', '''static gboolean
hub_begin (gpointer window)
{
    maybe_load_last_panel (window);
    return G_SOURCE_REMOVE;
}

static void
cc_window_constructed'''),
('    g_clear_pointer (&self->current_panel_id, g_free);','    home_destroy (self);\n    g_clear_pointer (&self->current_panel_id, g_free);'),
('    gtk_widget_class_bind_template_child (widget_class, CcWindow, search_bar);','    gtk_widget_class_bind_template_child_full (widget_class, "search_button", FALSE, 0);\n    gtk_widget_class_bind_template_child (widget_class, CcWindow, search_bar);'),
])
with (d/'cc-window.c').open('a') as f:f.write('\n#include "hub.inc"\n')
for f in ['hub.inc','hub.h','depth.inc','personal.inc']:shutil.copy2(src/f,d/f)
if version=='50.3':
    # 50 puts panels directly into the split view. Keep the dashboard in
    # its content page and route the panels into a nested navigation view.
    patch('cc-window.c',[
        ('    WinHome hub;', '    WinHome hub;\n    AdwNavigationView *navigation;'),
        ('    adw_navigation_split_view_set_content (self->split_view, ADW_NAVIGATION_PAGE (self->current_panel));',
         '''  if (self->navigation) {
      AdwNavigationPage *page = ADW_NAVIGATION_PAGE (self->current_panel);
      adw_navigation_view_replace (self->navigation, &page, 1);
  } else {
      adw_navigation_split_view_set_content (self->split_view, ADW_NAVIGATION_PAGE (self->current_panel));
  }'''),
    ])
    patch('hub.inc',[
        ('    g_object_ref (self->navigation);\n    adw_navigation_page_set_child (content,NULL);',
         '''    self->navigation=ADW_NAVIGATION_VIEW (adw_navigation_view_new ());
    g_object_ref_sink (self->navigation);
    content=ADW_NAVIGATION_PAGE (adw_navigation_page_new (GTK_WIDGET (self->navigation),_("Settings")));
    adw_navigation_split_view_set_content (self->split_view,content);
    adw_navigation_page_set_child (content,NULL);'''),
        ('cc_window_set_active_panel (self,NULL);','set_active_panel (self,NULL);'),
    ])
(d/'hub-style.inc').write_text(json.dumps((src/'home.css').read_text()+'\n'+(src/'personal/style.css').read_text()))
# Include only validated local icon files. No network access from Settings.
with (d/'art.inc').open('w') as f:
    for i,p in enumerate(sorted((src/'icons').glob('*'))):
        if p.suffix not in ['.svg','.png']:continue
        data=p.read_bytes()
        assert len(data)<32768
        f.write('if (g_str_equal (id,"'+p.stem+'")) { static const unsigned char icon[] = {'+','.join(map(str,data))+'}; return g_bytes_new_static (icon, sizeof icon); }\n')
patch('cc-panel-list.c',[
('static gboolean\nfilter_func', 'extern int hub_rank (const char *id, const char *query);\n\nstatic gboolean\nfilter_func'),
('        // Compare keywords', '        match = hub_rank (data->id,search_word) > 0;\n        // Compare keywords'),
('    a_strstr = g_strstr_len', '''    int ra=hub_rank (a_data->id, search);
    int rb=hub_rank (b_data->id, search);
    if (g_str_has_prefix (a_name,search)) ra=8;
    if (g_str_has_prefix (b_name,search)) rb=8;
    if (ra!=rb) return rb-ra;
    a_strstr = g_strstr_len''')])
patch('meson.build',[
    ("link_args : [meson.current_source_dir() / 'indicator.o']", "link_args : [meson.current_source_dir() / 'indicator.o',meson.current_source_dir() / 'libpersonal.a','-Wl,--gc-sections,--exclude-libs,libpersonal.a']"),
    ("link_depends : files('indicator.o')", "link_depends : files('indicator.o','libpersonal.a')")])
patch('cc-application.c',[
    ('static const GActionEntry cc_app_actions[] = {','''extern void cc_personal_request (CcWindow *window, int page);
extern gboolean cc_personal_available (void);
static void
personal_activated (GSimpleAction *action, GVariant *parameter, gpointer user_data)
{
    CcApplication *app=CC_APPLICATION (user_data);
    int page=g_variant_get_int32 (parameter);
    if (page<11 || page>13) return;
    g_application_activate (G_APPLICATION (app));
    cc_personal_request (app->window,page);
}
static const GActionEntry personal_entry[] = {
    { "personal-page", personal_activated, "i", NULL, NULL, { 0 } }
};
static const GActionEntry cc_app_actions[] = {'''),
    ('    g_action_map_add_action_entries (G_ACTION_MAP (self), cc_app_actions,','''    if (cc_personal_available ())
        g_action_map_add_action_entries (G_ACTION_MAP (self), personal_entry, 1, self);
    g_action_map_add_action_entries (G_ACTION_MAP (self), cc_app_actions,''')])
# Search-only entries. Leave native GNOME panel registration and policy intact.
patch('cc-panel-list.c',[
    ('    /* Select the correct row */','''    int page=GPOINTER_TO_INT (g_object_get_data (G_OBJECT (row),"personal-route"));
    if (page>=11 && page<=13) {
        gtk_widget_activate_action (GTK_WIDGET (row),"app.personal-page","i",page);
        CC_EXIT;
    }
    /* Select the correct row */''')])
with (d/'cc-panel-list.c').open('a') as fp:
    fp.write("""
void cc_personal_search (CcPanelList *self,int page,const char *id,const char *name,const char *description,const char *icon);
void
cc_personal_search (CcPanelList *self,int page,const char *id,const char *name,const char *description,const char *icon)
{
    char *keys[] = { NULL };
    RowData *data=row_data_new (CC_CATEGORY_PERSONALIZATION,id,name,description,keys,icon,CC_PANEL_VISIBLE);
    g_object_set_data (G_OBJECT (data->row),"personal-route",GINT_TO_POINTER (page));
    gtk_list_box_append (GTK_LIST_BOX (self->search_listbox),data->row);
}
""")

# Keep the distribution template and native controls intact. The secondary
# information dialog and the new summary share the same CcAboutPage instance.
# 50 uses a different system details dialog with no toast overlay.
if version=='51.2.1':
    about=d.parent/'panels/system/about/cc-about-page.c'
    with tarfile.open(str(d.parent)+".tar.xz") as archive:
        about.write_bytes(archive.extractfile(str(about)).read())
    shutil.copy2(src/'about.inc',about.parent/'win-pc.inc')
    patch('../panels/system/about/cc-about-page.c',[
    ('    AdwToastOverlay *toast_overlay;', '    AdwToastOverlay *toast_overlay, *native_overlay;\n    CcHostnameEntry *hostname_row;'),
    ('    gtk_widget_class_bind_template_child (widget_class, CcAboutPage, toast_overlay);','    gtk_widget_class_bind_template_child (widget_class, CcAboutPage, hostname_row);\n    gtk_widget_class_bind_template_child (widget_class, CcAboutPage, toast_overlay);'),
    ('adw_toast_overlay_add_toast (self->toast_overlay,','adw_toast_overlay_add_toast (self->native_overlay,'),
    ('CcAboutPage *self = CC_ABOUT_PAGE (user_data);','g_autoptr(CcAboutPage) self = CC_ABOUT_PAGE (user_data);'),
    ('get_gnome_shell_version_cb, self);','get_gnome_shell_version_cb, g_object_ref (self));'),
    ('    get_gnome_version_string (self);',''),
    ('    cc_about_page_setup_overview (self);\n    cc_about_page_setup_virt (self);','    pc_setup (self);'),
    ('static void\ncc_about_page_init (CcAboutPage *self)', '#include "win-pc.inc"\nstatic void\ncc_about_page_init (CcAboutPage *self)')])

# Keep the original, compiled mouse template for the native device dialog.
mouse=d.parent/'panels/mouse/cc-mouse-panel.c'
with tarfile.open(str(d.parent)+".tar.xz") as archive:
    mouse.write_bytes(archive.extractfile(str(mouse)).read())
shutil.copy2(src/'mouse.inc',mouse.parent/'win-mouse.inc')
patch('../panels/mouse/cc-mouse-panel.c',[
    ('static void\ncc_mouse_panel_init (CcMousePanel *self)', '#include "win-mouse.inc"\nstatic void\ncc_mouse_panel_init (CcMousePanel *self)'),
    ('    setup_dialog (self);','    setup_dialog (self);\n    pt_setup (self);')])
