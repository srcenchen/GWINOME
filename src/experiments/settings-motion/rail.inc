// SPDX-License-Identifier: GPL-2.0-or-later
// Included after CcPanelList's type definition in GNOME Settings 51.2.1.
// Only draw over the main category list. The real GtkListBox continues to
// own focus, gesture handling, accessibility, scrolling and row selection.
extern WinNavSpan win_nav_sample (WinNavSpan start, double center, gint64 elapsed);

static gboolean
win_nav_motion (CcPanelList *self)
{
    gboolean enabled = TRUE;
    GtkReducedMotion reduced = GTK_REDUCED_MOTION_NO_PREFERENCE;
    g_object_get (gtk_widget_get_settings (GTK_WIDGET (self)),
                  "gtk-enable-animations", &enabled,
                  "gtk-interface-reduced-motion", &reduced, NULL);
    return enabled && reduced != GTK_REDUCED_MOTION_REDUCE;
}

static gboolean
win_nav_tick (GtkWidget *widget, GdkFrameClock *clock, gpointer data)
{
    CcPanelList *self = CC_PANEL_LIST (widget);
    gtk_widget_queue_draw (widget);
    if (self->nav.active && gdk_frame_clock_get_frame_time (clock) - self->nav.time < 600000)
        return G_SOURCE_CONTINUE;
    self->nav.tick = 0;
    return G_SOURCE_REMOVE;
}

static void
win_nav_reset (CcPanelList *self)
{
    if (self->nav.tick)
        gtk_widget_remove_tick_callback (GTK_WIDGET (self), self->nav.tick);
    self->nav = (WinNavState) { 0 };
}

static void
win_nav_theme (CcPanelList *self)
{
    AdwStyleManager *manager = adw_style_manager_get_for_display (gtk_widget_get_display (GTK_WIDGET (self)));
    if (adw_style_manager_get_dark (manager) || adw_style_manager_get_high_contrast (manager))
        gtk_widget_remove_css_class (self->main_listbox, "win-nav");
    else
        gtk_widget_add_css_class (self->main_listbox, "win-nav");
    win_nav_reset (self);
    gtk_widget_queue_draw (GTK_WIDGET (self));
}

static void
win_nav_init (CcPanelList *self)
{
    GdkDisplay *display = gtk_widget_get_display (GTK_WIDGET (self));
    AdwStyleManager *manager = adw_style_manager_get_for_display (display);
    if (!g_object_get_data (G_OBJECT (display), "cc-win-nav-css")) {
        g_autoptr (GtkCssProvider) provider = gtk_css_provider_new ();
        gtk_css_provider_load_from_string (provider,
             "list.navigation-sidebar.win-nav > row {background-image:none; animation:none;"
             "transition:background-color 160ms cubic-bezier(.16,.84,.22,1),color 120ms ease-out;}"
             "@media (prefers-reduced-motion: reduce) {list.navigation-sidebar.win-nav > row {transition:none;}}");
        gtk_style_context_add_provider_for_display (display, GTK_STYLE_PROVIDER (provider),
                                                    GTK_STYLE_PROVIDER_PRIORITY_USER + 1);
        g_object_set_data (G_OBJECT (display), "cc-win-nav-css", GINT_TO_POINTER (1));
    }
    g_signal_connect_object (manager, "notify::dark", G_CALLBACK (win_nav_theme), self, G_CONNECT_SWAPPED);
    g_signal_connect_object (manager, "notify::high-contrast", G_CALLBACK (win_nav_theme), self, G_CONNECT_SWAPPED);
    g_signal_connect (self, "unmap", G_CALLBACK (win_nav_reset), NULL);
    win_nav_theme (self);
}

static void
win_nav_snapshot (GtkWidget *widget, GtkSnapshot *snapshot)
{
    CcPanelList *self = CC_PANEL_LIST (widget);
    WinNavState *nav = &self->nav;
    GTK_WIDGET_CLASS (cc_panel_list_parent_class)->snapshot (widget, snapshot);

    if (gtk_stack_get_visible_child (self->stack) != self->main_listbox ||
        gtk_stack_get_transition_running (self->stack) ||
        !gtk_widget_has_css_class (self->main_listbox, "win-nav")) {
        win_nav_reset (self);
        return;
    }
    GtkListBoxRow *row = gtk_list_box_get_selected_row (GTK_LIST_BOX (self->main_listbox));
    graphene_rect_t rect;
    GdkFrameClock *clock = gtk_widget_get_frame_clock (widget);
    if (!row || !clock || !gtk_widget_get_mapped (GTK_WIDGET (row)) ||
        !gtk_widget_compute_bounds (GTK_WIDGET (row), widget, &rect) || rect.size.height <= 0) {
        win_nav_reset (self);
        return;
    }
    const gint64 now = gdk_frame_clock_get_frame_time (clock);
    const int index = gtk_list_box_row_get_index (row);
    const double center = rect.origin.y + rect.size.height * .5;
    const WinNavSpan end = {center - 8., center + 8.};
    if (!nav->valid || !win_nav_motion (self) || (nav->index == index && nav->center != center)) {
        win_nav_reset (self);
        nav->valid = TRUE;
        nav->index = index;
        nav->center = center;
        nav->start = end;
    } else if (index != nav->index) {
        nav->start = win_nav_sample (nav->start, nav->center, now - nav->time);
        nav->index = index;
        nav->center = center;
        nav->time = now;
        nav->active = TRUE;
        if (!nav->tick)
            nav->tick = gtk_widget_add_tick_callback (widget, win_nav_tick, NULL, NULL);
    }
    if (now - nav->time >= 600000)
        nav->active = FALSE;
    const WinNavSpan pos = nav->active ? win_nav_sample (nav->start, center, now - nav->time) : end;
    const gboolean rtl = gtk_widget_get_direction (GTK_WIDGET (row)) == GTK_TEXT_DIR_RTL;
    const float left = rect.origin.x + (rtl ? rect.size.width - 3 : 0);
    const graphene_rect_t bounds = GRAPHENE_RECT_INIT (left, pos.top, 3., pos.bottom - pos.top);
    const GdkRGBA color = {0., 103.0/255, 192.0/255, 1.};
    GskRoundedRect pill;
    gsk_rounded_rect_init_from_rect (&pill, &bounds, 1.5f);
    gtk_snapshot_push_rounded_clip (snapshot, &pill);
    gtk_snapshot_append_color (snapshot, &color, &bounds);
    gtk_snapshot_pop (snapshot);
}
