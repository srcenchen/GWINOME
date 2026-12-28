// SPDX-License-Identifier: GPL-3.0-or-later
// A non-interactive marker above the original tab or sidebar. The application
// still owns all of the widgets, their activation, keyboard focus and sizes.
#include <gtk/gtk.h>
#include <math.h>

typedef struct { double lo, hi; } Span;
extern Span win_nav_sample(Span, double, gint64);
extern Span win_book_line(Span, double, gint64);
extern double win_tab_opacity(gint64, double);

typedef struct {
    GWeakRef nav, stack, selected, fading, title;
    guint tick;
    gboolean vertical, valid, running, trace, dark, contrast;
    gint64 since;
    Span start, shown;
} Track;
static Track *get_track(GtkWidget *overlay) {
    return g_object_get_data(G_OBJECT(overlay), "win4-track");
}
static void dispose(gpointer data) {
    Track *t = data;
    g_weak_ref_clear(&t->nav);
    g_weak_ref_clear(&t->stack);
    g_weak_ref_clear(&t->title);
    g_weak_ref_clear(&t->selected);
    g_weak_ref_clear(&t->fading);
    g_free(t);
}
static GtkWidget *page(Track *t) {
    g_autoptr(GtkWidget) host = g_weak_ref_get(&t->stack);
    if (!host) return NULL;
    if (t->vertical) return gtk_stack_get_visible_child(GTK_STACK(host));
    GtkNotebook *book = GTK_NOTEBOOK(host);
    int i = gtk_notebook_get_current_page(book);
    return i < 0 ? NULL : gtk_notebook_get_nth_page(book, i);
}
static gboolean motion(GtkWidget *w) {
    gboolean enabled;
    GtkReducedMotion reduced;
    g_object_get(gtk_widget_get_settings(w), "gtk-enable-animations", &enabled,
                 "gtk-interface-reduced-motion", &reduced, NULL);
    return enabled && reduced != GTK_REDUCED_MOTION_REDUCE;
}
static void fade(Track *t, gint64 elapsed) {
    g_autoptr(GtkWidget) p = g_weak_ref_get(&t->fading);
    if (!p) return;
    double opacity = win_tab_opacity(elapsed, t->vertical ? .78 : .8);
    gtk_widget_set_opacity(p, opacity);
    g_autoptr(GtkWidget) title = g_weak_ref_get(&t->title);
    if (title) gtk_widget_set_opacity(title,opacity);
    if (elapsed >= 185000) {
        g_weak_ref_set(&t->fading, NULL);
        if (t->trace) g_printerr("FOUR restored opacity=%.2f\n", gtk_widget_get_opacity(p));
    }
}
static void stop(GtkWidget *w) {
    Track *t = get_track(w);
    if (t->tick) gtk_widget_remove_tick_callback(w, t->tick);
    t->tick = 0;
    t->running = FALSE;
    fade(t, 185000);
}
static void unmap(GtkWidget *w, gpointer unused) {
    stop(w);
    get_track(w)->valid = FALSE;
}
static gboolean frame(GtkWidget *w, GdkFrameClock *clock, gpointer unused) {
    Track *t = get_track(w);
    gint64 elapsed = gdk_frame_clock_get_frame_time(clock) - t->since;
    if (!motion(w)) elapsed = 600000;
    fade(t, elapsed);
    gtk_widget_queue_draw(w);
    if (elapsed < 600000 && (t->running || elapsed < 185000)) return G_SOURCE_CONTINUE;
    t->running = FALSE;
    t->tick = 0;
    if (t->trace) g_printerr("FOUR settled dt=%"G_GINT64_FORMAT"\n", elapsed);
    return G_SOURCE_REMOVE;
}
static void change(GObject *host, GParamSpec *spec, GtkWidget *w) {
    Track *t = get_track(w);
    GtkWidget *p = page(t);
    g_autoptr(GtkWidget) old = g_weak_ref_get(&t->selected);
    if (p == old) return;
    stop(w);
    g_weak_ref_set(&t->selected, p);
    // Some fonts paint a pixel above GTK's text damage rectangle. Alternate
    // equivalent solid/gradient backgrounds so even instant page changes
    // invalidate the whole title surface, without redrawing the whole window.
    g_autoptr(GtkWidget) title = g_weak_ref_get(&t->title);
    if (title) {
        if (gtk_widget_has_css_class(title,"win4-paint"))
            gtk_widget_remove_css_class(title,"win4-paint");
        else gtk_widget_add_css_class(title,"win4-paint");
    }
    gtk_widget_queue_draw(w);
    GdkFrameClock *clock = gtk_widget_get_frame_clock(w);
    if (!p || !old || !clock || !gtk_widget_get_mapped(w) || t->contrast || !motion(w)) {
        t->valid = FALSE;
        if (t->trace) g_printerr("FOUR instant mapped=%d\n", gtk_widget_get_mapped(w));
        return;
    }
    t->start = t->shown;
    t->running = t->vertical && t->valid;
    t->since = gdk_frame_clock_get_frame_time(clock);
    if (gtk_widget_get_opacity(p) == 1.) {
        g_weak_ref_set(&t->fading, p);
        fade(t, 0);
    }
    if (t->trace) g_printerr("FOUR change vertical=%d start=%.1f:%.1f opacity=%.2f\n",
                            t->vertical, t->start.lo, t->start.hi, gtk_widget_get_opacity(p));
    t->tick = gtk_widget_add_tick_callback(w, frame, NULL, NULL);
}
static void layout_changed(GtkWidget *w) {
    Track *t = get_track(w);
    t->running = FALSE;
    t->valid = FALSE;
    gtk_widget_queue_draw(w);
}
static void style(GtkWidget *w) {
    Track *t = get_track(w);
    g_autoptr(GtkWidget) nav = g_weak_ref_get(&t->nav);
    if (!nav) return;
    GtkInterfaceColorScheme scheme;
    GtkInterfaceContrast contrast;
    g_autofree char *theme = NULL;
    gboolean prefer_dark;
    g_object_get(gtk_widget_get_settings(w), "gtk-interface-contrast", &contrast,
        "gtk-interface-color-scheme", &scheme, "gtk-theme-name", &theme,
        "gtk-application-prefer-dark-theme", &prefer_dark, NULL);
    t->dark = prefer_dark || scheme == GTK_INTERFACE_COLOR_SCHEME_DARK || (theme && strstr(theme,"dark"));
    t->contrast = contrast == GTK_INTERFACE_CONTRAST_MORE || (theme && strstr(theme,"HighContrast"));
    if (t->contrast) gtk_widget_remove_css_class(nav, "win4-live");
    else gtk_widget_add_css_class(nav, "win4-live");
    stop(w);
    layout_changed(w);
}
static gboolean bounds(GtkWidget *child, GtkWidget *w, graphene_rect_t *box) {
    return child && gtk_widget_get_mapped(child) && gtk_widget_compute_bounds(child,w,box)
        && box->size.width > 0 && box->size.height > 0;
}
static void paint(GtkDrawingArea *area, cairo_t *cr, int width, int height, gpointer data) {
    Track *t = data;
    GtkWidget *w = GTK_WIDGET(area);
    g_autoptr(GtkWidget) nav = g_weak_ref_get(&t->nav);
    GtkWidget *p = page(t);
    GdkFrameClock *clock = gtk_widget_get_frame_clock(w);
    graphene_rect_t r, body;
    double center, axis, radius;
    if (!nav || !p || !clock || t->contrast) goto clear;
    if (t->vertical) {
        GtkWidget *row = GTK_WIDGET(gtk_list_box_get_selected_row(GTK_LIST_BOX(nav)));
        if (!bounds(row, w, &r)) goto clear;
        center = r.origin.y + .5*r.size.height;
        if (center < 0 || center > height) goto clear;
        axis = r.origin.x + (gtk_widget_get_direction(row) == GTK_TEXT_DIR_RTL ? r.size.width-1.5 : 1.5);
        radius = 8.;
    } else {
        GtkWidget *label = gtk_notebook_get_tab_label(GTK_NOTEBOOK(nav),p);
        if (!bounds(label,w,&r) || !bounds(gtk_widget_get_parent(p),w,&body)) goto clear;
        center = r.origin.x + .5*r.size.width;
        if (center < 0 || center > width) goto clear;
        axis = body.origin.y - 2.5;
        radius = 9.;
    }
    gint64 dt = gdk_frame_clock_get_frame_time(clock) - t->since;
    Span dest = {center - radius, center + radius};
    if (!t->running || !t->valid) t->shown = dest;
    else t->shown = (t->vertical ? win_nav_sample : win_book_line)(t->start,center,dt);
    if (t->trace && (!t->valid || t->running))
        g_printerr("FOUR marker %.1f:%.1f center=%.1f axis=%.1f dt=%"G_GINT64_FORMAT"\n",
                    t->shown.lo, t->shown.hi, center, axis, dt);
    t->valid = TRUE;
    if (t->dark) cairo_set_source_rgb(cr,96./255,205./255,1.);
    else cairo_set_source_rgb(cr,0.,103./255,192./255);
    cairo_set_line_width(cr,3.);
    cairo_set_line_cap(cr, CAIRO_LINE_CAP_ROUND);
    if (t->vertical) {
        cairo_move_to(cr,axis,t->shown.lo+1.5);
        cairo_line_to(cr,axis,t->shown.hi-1.5);
    } else {
        cairo_move_to(cr,t->shown.lo+1.5,axis);
        cairo_line_to(cr,t->shown.hi-1.5,axis);
    }
    cairo_stroke(cr);
    return;
clear:
    t->valid = t->running = FALSE;
}

static void attach(GtkWidget *nav, GtkWidget *stack, GtkWidget *content, GtkWidget *title) {
    if (!content || g_object_get_data(G_OBJECT(nav),"win4-attached")) return;
    GtkWidget *parent = gtk_widget_get_parent(content);
    if (!GTK_IS_BOX(parent)) return;
    gboolean vertical = nav != stack;
    GtkWidget *prev = gtk_widget_get_prev_sibling(content);
    GtkWidget *wrapper = gtk_overlay_new();
    GtkWidget *area = gtk_drawing_area_new();
    gtk_widget_set_can_target(area, FALSE);
    gtk_widget_set_focusable(area, FALSE);
    gtk_widget_set_overflow(area, GTK_OVERFLOW_HIDDEN);
    gtk_widget_set_hexpand(wrapper, gtk_widget_compute_expand(content, GTK_ORIENTATION_HORIZONTAL));
    gtk_widget_set_vexpand(wrapper, gtk_widget_compute_expand(content, GTK_ORIENTATION_VERTICAL));
    g_object_ref(content);
    gtk_box_remove(GTK_BOX(parent),content);
    gtk_box_insert_child_after(GTK_BOX(parent),wrapper,prev);
    gtk_overlay_set_child(GTK_OVERLAY(wrapper),content);
    g_object_bind_property(content,"visible",wrapper,"visible",G_BINDING_SYNC_CREATE);
    g_object_unref(content);
    gtk_overlay_add_overlay(GTK_OVERLAY(wrapper),area);
    Track *t = g_new0(Track,1);
    t->vertical = vertical;
    t->trace = g_getenv("WIN4_TRACE") != NULL;
    g_weak_ref_init(&t->nav,nav);
    g_weak_ref_init(&t->title,title);
    g_weak_ref_init(&t->stack,stack);
    g_weak_ref_init(&t->selected,page(t));
    g_weak_ref_init(&t->fading,NULL);
    g_object_set_data_full(G_OBJECT(area),"win4-track",t,dispose);
    g_object_set_data(G_OBJECT(nav),"win4-attached",GINT_TO_POINTER(1));
    gtk_drawing_area_set_draw_func(GTK_DRAWING_AREA(area),paint,t,NULL);
    g_signal_connect(area,"unmap",G_CALLBACK(unmap),NULL);
    g_signal_connect_swapped(area,"resize",G_CALLBACK(layout_changed),area);
    g_signal_connect_object(stack,vertical ? "notify::visible-child":"notify::page",
                            G_CALLBACK(change),area,0);
    if (vertical) {
        gtk_stack_set_transition_type(GTK_STACK(stack),GTK_STACK_TRANSITION_TYPE_NONE);
        GtkAdjustment *adjustment = gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(content));
        g_signal_connect_object(adjustment,"value-changed",G_CALLBACK(layout_changed),area,G_CONNECT_SWAPPED);
        g_signal_connect_object(adjustment,"changed",G_CALLBACK(layout_changed),area,G_CONNECT_SWAPPED);
        g_signal_connect_object(nav,"row-selected",G_CALLBACK(gtk_widget_queue_draw),area,G_CONNECT_SWAPPED);
    }
    GdkDisplay *display = gtk_widget_get_display(area);
    if (!g_object_get_data(G_OBJECT(display),"win4-css")) {
        g_autoptr(GtkCssProvider) css = gtk_css_provider_new();
        gtk_css_provider_load_from_string(css,
          "notebook.win4-live > header.top > tabs > tab, list.navigation-sidebar.win4-live > row {"
          "background-image:none; animation:none; box-shadow:none;"
          "transition:background-color 160ms cubic-bezier(.16,.84,.22,1), color 120ms ease-out;}"
          "notebook.win4-live > header.top > tabs > tab {transition:none;}"
          ".win4-title {padding:3px 0; background-color:var(--headerbar-bg-color,transparent);}"
          ".win4-title.win4-paint:not(:backdrop) {background-image:linear-gradient("
          "var(--headerbar-bg-color,transparent),var(--headerbar-bg-color,transparent)); transition:none;}"
          ".win4-title:backdrop {background-color:var(--headerbar-backdrop-color,transparent);}"
          /* GTK allocates the hidden overflow arrows at 0x0. Let only their
           * decorative images overhang, without widening either hit area. */
          "notebook.win4-live > header > tabs > arrow {margin:0; padding:0; border:0; min-width:24px; min-height:20px;}"
          "notebook.win4-live > header > tabs > arrow > image {margin:0 -8px;}"
          "notebook.win4-live > stack > :focus-within {animation:none;}"
          "@media (prefers-reduced-motion:reduce) {notebook.win4-live > header.top > tabs > tab,"
          "list.navigation-sidebar.win4-live > row {transition:none;}}");
        gtk_style_context_add_provider_for_display(display, GTK_STYLE_PROVIDER(css),
                                                    GTK_STYLE_PROVIDER_PRIORITY_USER+1);
        g_object_set_data(G_OBJECT(display),"win4-css",GINT_TO_POINTER(1));
    }
    const char *options[] = {"notify::gtk-interface-contrast", "notify::gtk-interface-color-scheme",
        "notify::gtk-theme-name", "notify::gtk-application-prefer-dark-theme",
        "notify::gtk-interface-reduced-motion","notify::gtk-enable-animations",NULL};
    for (int i=0; options[i]; i++)
        g_signal_connect_object(gtk_widget_get_settings(area),options[i],G_CALLBACK(style),area,G_CONNECT_SWAPPED);
    style(area);
    if (t->trace) g_printerr("FOUR attached vertical=%d motion=%d dark=%d contrast=%d\n",
                            vertical, motion(area), t->dark, t->contrast);
}

void win4_book(GtkWidget *book) {
    if (!GTK_IS_NOTEBOOK(book)) return;
    attach(book,book,book,NULL);
}
void win4_side(GtkWidget *list, GtkWidget *stack, GtkWidget *title) {
    if (GTK_IS_LIST_BOX(list) && GTK_IS_STACK(stack))
        attach(list,stack,gtk_widget_get_ancestor(list,GTK_TYPE_SCROLLED_WINDOW),title);
}
