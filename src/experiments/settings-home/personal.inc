// SPDX-License-Identifier: GPL-2.0-or-later
// The Rust page owns only its GTK children. Settings owns history, focus,
// window controls, geometry and compositor snapshots.
extern void win_preferences (GtkBox *host, GSettings *s, int page, int chinese);
static GtkWidget *hub_scroll (void);
void cc_personal_request (CcWindow *self, int page);
gboolean cc_personal_available (void);

static GSettings *personal_settings (void)
{
    g_autofree char *dir = g_build_filename (g_get_user_data_dir (), "gnome-shell", "extensions",
                                              "taskbar-start@local", "schemas", NULL);
    g_autoptr(GSettingsSchemaSource) src =
        g_settings_schema_source_new_from_directory (dir, NULL, FALSE, NULL);
    if (!src) return NULL;
    g_autoptr(GSettingsSchema) schema =
        g_settings_schema_source_lookup (src, "org.gnome.shell.extensions.winbar", FALSE);
    if (!schema || g_strcmp0 (g_settings_schema_get_path (schema),"/org/gnome/shell/extensions/winbar/")) return NULL;
    static const char *keys[] = {
        "task-view","show-seconds","always-show-bell","align-left","auto-hide","show-badges",
        "show-flashing","hover-previews","desktop-corner","all-displays","all-windows",
        "start-show-settings","start-show-files","start-show-documents","start-show-downloads",
        "start-show-music","start-show-pictures","start-show-videos","start-show-network","start-show-home",
        "ime-toolbar-enabled","indicator-position","start-layout","tray-pinned","tray-hidden-order"
    };
    for (guint i=0;i<G_N_ELEMENTS(keys);i++) {
        const char *name=keys[i];
        if (!g_settings_schema_has_key (schema,name)) return NULL;
        g_autoptr(GSettingsSchemaKey) key=g_settings_schema_get_key (schema,name);
        const GVariantType *type = g_str_has_prefix (name,"tray-") ? G_VARIANT_TYPE_STRING_ARRAY :
            (g_str_equal (name,"start-layout") || g_str_equal (name,"indicator-position")) ?
            G_VARIANT_TYPE_UINT32 : G_VARIANT_TYPE_BOOLEAN;
        if (!g_variant_type_equal (g_settings_schema_key_get_value_type (key),type)) return NULL;
    }
    return g_settings_new_full (schema,NULL,NULL);
}

gboolean cc_personal_available (void)
{
    g_autoptr(GSettings) settings=personal_settings ();
    return settings!=NULL;
}

void cc_personal_request (CcWindow *self, int page)
{
    if (self->hub.disposing || page<11 || page>13) return;
    if (!self->hub.ready) self->hub.pending=page;
    else home_navigate (self,page,TRUE);
}

static void personal_show (CcWindow *self, int page)
{
    WinHome *h=&self->hub;
    const char *key = page==11?"taskbar":page==12?"start":"folders";
    if (!gtk_stack_get_child_by_name (h->body,key)) {
        AdwToolbarView *toolbar=ADW_TOOLBAR_VIEW (style_h (adw_toolbar_view_new (),"hub-dash"));
        GtkWidget *top=style_h (adw_header_bar_new (),"hub-top");
        adw_header_bar_set_title_widget (ADW_HEADER_BAR (top), hbox (0));
        adw_toolbar_view_add_top_bar (toolbar,top);
        adw_toolbar_view_set_top_bar_style (toolbar,ADW_TOOLBAR_FLAT);
        GtkWidget *line=style_h (style_h (hbox (10),"hub-crumb"),"personal-title");
        append_h (line,hub_button (self,4,hlabel (hub_title (4),NULL),"hub-up"));
        append_h (line,hsymbol ("go-next-symbolic",16));
        if (page==13) {
            append_h (line,hub_button (self,12,hlabel (TXT ("开始","Start"),NULL),"hub-up"));
            append_h (line,hsymbol ("go-next-symbolic",16));
        }
        const char *suffix=page==11?TXT ("任务栏","Taskbar"):
            page==12?TXT ("开始","Start"):TXT ("文件夹","Folders");
        GtkWidget *title=append_h (line,grow_h (hlabel (suffix,NULL)));
        gtk_accessible_update_property (GTK_ACCESSIBLE (title),GTK_ACCESSIBLE_PROPERTY_LEVEL,1,-1);
        adw_toolbar_view_add_top_bar (toolbar,line);
        GtkWidget *scroll=hub_scroll ();
        GtkWidget *box=style_h (vbox (3),"personal");
        gtk_widget_set_valign (box,GTK_ALIGN_START);
        win_preferences (GTK_BOX (box),h->preferences,page,TXT (1,0));
        gtk_scrolled_window_set_child (GTK_SCROLLED_WINDOW (scroll),box);
        adw_toolbar_view_set_content (toolbar,scroll);
        gtk_stack_add_named (h->body,GTK_WIDGET (toolbar),key);
    }
    gtk_stack_set_visible_child_name (h->body,key);
}
