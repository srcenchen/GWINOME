// SPDX-License-Identifier: GPL-2.0-or-later
// Keep GNOME's own device manager, touchpad, stick, and test actions on this
// same CcMousePanel. Never store a copy of the device settings.
#define PT_TEXT(c,e) (g_str_has_prefix (g_get_language_names ()[0],"zh") ? (c) : (e))
extern void win_mouse_page (GtkScrolledWindow *, GtkButton *, GtkButton *, GSettings *, int);

// A Dropdown owns the popover and all of its built-in keyboard and AT actions.
// Focus only a live, visible list. Leave future non-list implementations alone.
static GtkWidget *
pt_find (GtkWidget *parent, GType type)
{
    for (GtkWidget *c=gtk_widget_get_first_child(parent);c;c=gtk_widget_get_next_sibling(c)) {
        if (G_TYPE_CHECK_INSTANCE_TYPE(c,type)) return c;
        GtkWidget *match=pt_find(c,type);
        if (match) return match;
    }
    return NULL;
}
static gboolean
pt_focus_item (gpointer user_data)
{
    GtkDropDown *drop=GTK_DROP_DOWN(user_data);
    GtkWidget *popup=pt_find(GTK_WIDGET(drop),GTK_TYPE_POPOVER);
    if (!popup || !gtk_widget_get_mapped(popup)) return G_SOURCE_REMOVE;
    GtkWidget *list=pt_find(popup,GTK_TYPE_LIST_VIEW);
    guint selected=gtk_drop_down_get_selected(drop);
    if (list && gtk_widget_get_mapped(list) && selected!=GTK_INVALID_LIST_POSITION) {
        GtkListView *view=GTK_LIST_VIEW(list);
        GtkSelectionModel *model=gtk_list_view_get_model(view);
        if (model && selected<g_list_model_get_n_items(G_LIST_MODEL(model)))
            gtk_list_view_scroll_to(view,selected,GTK_LIST_SCROLL_FOCUS,NULL);
    }
    return G_SOURCE_REMOVE;
}
static void
pt_open (GtkPopover *popover,GtkDropDown *drop)
{
    g_idle_add_full (G_PRIORITY_HIGH_IDLE,pt_focus_item,g_object_ref(drop),g_object_unref);
}
static void
pt_offset (GtkDropDown *drop,GParamSpec *spec,GtkPopover *popover)
{
    // Align the selected choice with the closed field. Large-font and long
    // menus use the toolkit placement so they can flip or scroll at edges.
    GtkSettings *settings=gtk_widget_get_settings(GTK_WIDGET(drop));
    int dpi=0;
    g_object_get(settings,"gtk-xft-dpi",&dpi,NULL);
    guint i=gtk_drop_down_get_selected(drop);
    gboolean short_list=g_list_model_get_n_items(gtk_drop_down_get_model(drop))==2;
    gtk_popover_set_offset(popover,0,(short_list && i<2 && dpi<=105*1024) ? -48-36*(int)i : 0);
}
void win_point_choices (GtkDropDown *drop);
void win_point_choices (GtkDropDown *drop)
{
    GtkWidget *popup=pt_find(GTK_WIDGET(drop),GTK_TYPE_POPOVER);
    if (!popup) return;
    g_signal_connect_object(popup,"map",G_CALLBACK(pt_open),drop,0);
    g_signal_connect_object(drop,"notify::selected",G_CALLBACK(pt_offset),popup,0);
    pt_offset(drop,NULL,GTK_POPOVER(popup));
}

static void
pt_native (GtkButton *button, CcMousePanel *self)
{
    AdwDialog *dialog=g_object_get_data (G_OBJECT(self),"pt-advanced");
    adw_dialog_present (dialog,GTK_WIDGET(self));
}

static void
pt_primary (CcMousePanel *self)
{
    // The native left/right group normally reads this only during init.
    // Block its write handler even if a policy locked the setting mid-session.
    g_signal_handlers_block_by_func (self->primary_toggle_group,on_primary_button_changed_cb,self);
    adw_toggle_group_set_active_name (self->primary_toggle_group,
                                     g_settings_get_boolean(self->mouse_settings,"left-handed")?"right":"left");
    g_signal_handlers_unblock_by_func (self->primary_toggle_group,on_primary_button_changed_cb,self);
}

static void
pt_setup (CcMousePanel *self)
{
    AdwNavigationPage *page=ADW_NAVIGATION_PAGE (self);
    GtkWidget *native=adw_navigation_page_get_child (page);
    if (!ADW_IS_BREAKPOINT_BIN (native)) return;
    GtkWidget *bar=adw_toolbar_view_new ();
    gtk_widget_add_css_class (bar,"pt-toolbar");
    GtkWidget *head=adw_header_bar_new ();
    adw_toolbar_view_add_top_bar (ADW_TOOLBAR_VIEW (bar),head);
    GtkWidget *scroll=gtk_scrolled_window_new ();
    adw_toolbar_view_set_content (ADW_TOOLBAR_VIEW (bar),scroll);

    AdwDialog *dialog=adw_dialog_new ();
    g_object_set_data_full (G_OBJECT(self),"pt-advanced",g_object_ref_sink (dialog),g_object_unref);
    adw_dialog_set_content_width (dialog,650);
    adw_dialog_set_content_height (dialog,650);
    adw_dialog_set_title (dialog,PT_TEXT ("鼠标和触摸板","Mouse & Touchpad"));
    g_object_ref (native);
    adw_navigation_page_set_child (page,bar);
    adw_dialog_set_child (dialog,native);
    g_object_unref (native);
    g_signal_connect_object (self->mouse_settings,"changed::left-handed",
                             G_CALLBACK (pt_primary),self,G_CONNECT_SWAPPED);
    GtkWidget *advanced=gtk_button_new ();
    GtkWidget *test=gtk_button_new ();
    g_signal_connect_object (advanced,"clicked",G_CALLBACK (pt_native),self,0);
    g_signal_connect_object (test,"clicked",G_CALLBACK (test_button_row_activated_cb),self,G_CONNECT_SWAPPED);
    win_mouse_page (GTK_SCROLLED_WINDOW (scroll),GTK_BUTTON (advanced),
                    GTK_BUTTON (test), self->mouse_settings, PT_TEXT(1,0));
}
