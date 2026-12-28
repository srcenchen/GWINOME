// SPDX-License-Identifier: GPL-2.0-or-later
// GTK 3 module. The public GtkNotebook API owns selection, layout, DND,
// focus and keyboard navigation. Draw only in the notebook's own header.
#include <gtk/gtk.h>
#include <gmodule.h>
#include <math.h>

#define MARK "winbook-motion"
#define ENTER "winbook-appear"
typedef struct { double left, right; } Line;
extern Line win_book_line (Line start, double center, gint64 elapsed);
typedef struct {
    GWeakRef page;
    Line from, shown;
    double x;
    int y;
    gint64 epoch;
    guint tick;
    gboolean visible, enter, switching, dark, contrast;
} Track;

static gboolean trace, reduced;
#include "meld.inc"
static const char css[] =
    "notebook." MARK " > header.top > tabs > tab,"
    "notebook." MARK " > header.top > tabs > tab:checked {"
    "  background-image:none; animation:none; box-shadow:none; }"
    "notebook." MARK ".winbook-quiet > header.top > tabs > tab:checked label {animation:none;}"
    "notebook." MARK ".winbook-quiet > header.top > tabs > tab {transition:none;}"
    "@keyframes winbook-content {from {opacity:0.78;} to {opacity:1;}}"
    "notebook." MARK " > stack > ." ENTER " {"
    "  animation:winbook-content 185ms cubic-bezier(0,0,0,1); }";
static void
read_motion (GSettings *s, const gchar *key, gpointer data)
{
    char *name = g_settings_get_string (s, "reduced-motion");
    reduced = g_strcmp0 (name, "reduce") == 0;
    g_free (name);
}
static void
prepare (GtkWidget *w)
{
    GdkScreen *screen = gtk_widget_get_screen (w);
    if (g_object_get_data (G_OBJECT (screen), MARK)) return;
    GtkCssProvider *style = gtk_css_provider_new ();
    GError *err = NULL;
    if (gtk_css_provider_load_from_data (style, css, -1, &err)) {
        gtk_style_context_add_provider_for_screen (screen, GTK_STYLE_PROVIDER (style),
                                                   GTK_STYLE_PROVIDER_PRIORITY_USER + 1);
        g_object_set_data (G_OBJECT (screen), MARK, GINT_TO_POINTER (1));
    } else {
        if (trace) g_printerr ("BOOK CSS %s\n", err->message);
        g_clear_error (&err);
    }
    g_object_unref (style);
}
static void
finish_fade (Track *tr)
{
    if (!tr->enter) return;
    tr->enter = FALSE;
    GtkWidget *page = g_weak_ref_get (&tr->page);
    if (page) {
        if (!gtk_widget_in_destruction (page))
            gtk_style_context_remove_class (gtk_widget_get_style_context (page), ENTER);
        g_object_unref (page);
    }
}
static void
stop (GtkWidget *w, Track *tr)
{
    if (tr->tick) gtk_widget_remove_tick_callback (w, tr->tick);
    tr->tick = 0;
    tr->switching = FALSE;
    finish_fade (tr);
}
static void
clear_track (gpointer data)
{
    Track *tr = data;
    g_weak_ref_clear (&tr->page);
    g_free (tr);
}
static void
unmap (GtkWidget *w, Track *tr)
{
    stop (w, tr);
    tr->visible = FALSE;
}
static gboolean
enabled (GtkWidget *w)
{
    gboolean play = FALSE;
    g_object_get (gtk_widget_get_settings (w), "gtk-enable-animations", &play, NULL);
    return play && !reduced;
}
static gboolean
advance (GtkWidget *w, GdkFrameClock *clock, gpointer data)
{
    Track *tr = data;
    gint64 dt = gdk_frame_clock_get_frame_time (clock) - tr->epoch;
    if (!enabled (w)) dt = 600000;
    if (dt >= 190000) finish_fade (tr);
    if (dt < 190000) return G_SOURCE_CONTINUE;
    tr->tick = 0;
    return G_SOURCE_REMOVE;
}
static void
select_page (GtkWidget *w, GParamSpec *ps, Track *tr)
{
    GtkNotebook *book = GTK_NOTEBOOK (w);
    int selected = gtk_notebook_get_current_page (book);
    GtkWidget *next = selected < 0 ? NULL : gtk_notebook_get_nth_page (book, selected);
    GtkWidget *old = g_weak_ref_get (&tr->page);
    if (old != next) {
        stop (w, tr);
        tr->switching = old && next && tr->visible && gtk_widget_get_mapped (w) && enabled (w);
        g_weak_ref_set (&tr->page, next);
        if (tr->switching && gtk_widget_get_opacity (next) >= 0.999) {
            tr->enter = TRUE;
            gtk_style_context_add_class (gtk_widget_get_style_context (next), ENTER);
        }
        gtk_widget_queue_draw (w);
    }
    g_clear_object (&old);
}
// Resolve actual label geometry after GTK has scrolled the active tab into view.
// Custom page margins, asymmetric labels and the RTL direction are in physical
// order already. If no label is exposed, leave the native style in place.
static gboolean
position (GtkWidget *w, double *x, int *y)
{
    GtkNotebook *b = GTK_NOTEBOOK (w);
    if (!gtk_notebook_get_show_tabs (b) || gtk_notebook_get_tab_pos (b) != GTK_POS_TOP ||
        !g_object_get_data (G_OBJECT (gtk_widget_get_screen (w)), MARK)) return FALSE;
    int i = gtk_notebook_get_current_page (b);
    if (i < 0) return FALSE;
    GtkWidget *page = gtk_notebook_get_nth_page (b, i);
    GtkWidget *label = page ? gtk_notebook_get_tab_label (b, page) : NULL;
    int lx, ly, cy;
    if (!label || !gtk_widget_get_mapped (label) ||
        !gtk_widget_translate_coordinates (label,w,0,0,&lx,&ly) ||
        !gtk_widget_translate_coordinates (page,w,0,0,NULL,&cy)) return FALSE;
    cy -= gtk_widget_get_margin_top (page);
    int bottom = ly + gtk_widget_get_allocated_height (label);
    *x = round (lx + gtk_widget_get_allocated_width (label)*0.5);
    *y = cy - 8;
    if (trace && !g_object_get_data (G_OBJECT (label), MARK)) {
        g_printerr ("BOOK label %d xy=%d,%d wh=%d,%d page=%d center=%.0f y=%d\n",
            i,lx,ly,gtk_widget_get_allocated_width(label),gtk_widget_get_allocated_height(label),cy,*x,*y);
        g_object_set_data (G_OBJECT (label), MARK, GINT_TO_POINTER (1));
    }
    return cy >= 18 && cy >= bottom - 2 && cy <= bottom + 30 &&
           *x >= 10 && *x <= gtk_widget_get_allocated_width (w)-10;
}
static void
theme (GtkWidget *w, Track *tr)
{
    char *name = NULL;
    gboolean dark = FALSE;
    g_object_get (gtk_widget_get_settings (w), "gtk-theme-name", &name,
                  "gtk-application-prefer-dark-theme", &dark, NULL);
    tr->dark = dark || (name && g_str_has_suffix (name, "-dark"));
    tr->contrast = name && g_str_has_prefix (name, "HighContrast");
    g_free (name);
}
static void
layout (GtkWidget *w, Track *tr)
{
    double x;
    int y;
    gboolean ok = !tr->contrast && position (w,&x,&y);
    GtkStyleContext *sc = gtk_widget_get_style_context (w);
    if (!ok) {
        if (tr->visible || tr->switching) unmap (w,tr);
        if (gtk_style_context_has_class (sc, MARK)) gtk_style_context_remove_class (sc, MARK);
        return;
    }
    if (!enabled (w)) {
        if (!gtk_style_context_has_class (sc,"winbook-quiet"))
            gtk_style_context_add_class (sc,"winbook-quiet");
    } else if (gtk_style_context_has_class (sc,"winbook-quiet"))
        gtk_style_context_remove_class (sc,"winbook-quiet");
    if (!gtk_style_context_has_class (sc,MARK)) gtk_style_context_add_class (sc, MARK);
    if (tr->switching && tr->visible && tr->y == y && tr->x != x && enabled (w)) {
        tr->shown = (Line){x-9,x+9};
        tr->epoch = gdk_frame_clock_get_frame_time (gtk_widget_get_frame_clock (w));
        tr->tick = gtk_widget_add_tick_callback (w, advance, tr, NULL);
        if (trace) g_printerr ("BOOK static %.1f %.1f %.0f\n",tr->shown.left,tr->shown.right,x);
    } else if (!tr->visible || tr->switching || tr->x != x || tr->y != y) {
        stop (w,tr);
        tr->shown = (Line){x-9,x+9};
    }
    tr->visible = TRUE;
    tr->switching = FALSE;
    tr->x=x;
    tr->y=y;
}
static gboolean
draw (GtkWidget *w, cairo_t *cr, Track *tr)
{
    if (!gtk_widget_get_mapped (w)) return FALSE;
    if (tr->switching || !tr->visible) layout (w,tr);
    if (!tr->visible) return FALSE;
    cairo_save (cr);
    if (tr->dark) cairo_set_source_rgb (cr, 96./255., 205./255., 1.);
    else cairo_set_source_rgb (cr, 0., 103./255., 192./255.);
    cairo_set_line_width (cr, 3.);
    cairo_set_line_cap (cr, CAIRO_LINE_CAP_ROUND);
    cairo_move_to (cr, tr->shown.left + 1.5, tr->y + 1.5);
    cairo_line_to (cr, tr->shown.right - 1.5, tr->y + 1.5);
    cairo_stroke (cr);
    cairo_restore (cr);
    return FALSE;
}
static void
allocate (GtkWidget *w, GtkAllocation *r, Track *tr)
{
    if (gtk_widget_get_mapped (w)) layout (w,tr);
}
static void
map (GtkWidget *w, Track *tr)
{
    theme (w,tr);
    prepare (w);
    select_page (w,NULL,tr);
    layout (w,tr);
}
static void
style_changed (GtkWidget *w, Track *tr)
{
    if (!gtk_widget_get_mapped (w)) return;
    gboolean old = tr->contrast;
    theme (w,tr);
    if (old != tr->contrast) gtk_widget_queue_resize (w);
}
static gboolean
bind (GSignalInvocationHint *hint, guint n, const GValue *v, gpointer unused)
{
    GtkWidget *w = g_value_get_object (v);
    if (g_object_get_data (G_OBJECT (w), MARK) || gtk_widget_in_destruction (w)) return TRUE;
    Track *tr = g_new0 (Track,1);
    g_weak_ref_init (&tr->page,NULL);
    g_object_set_data_full (G_OBJECT (w), MARK, tr, clear_track);
    g_signal_connect_after (w, "map", G_CALLBACK (map), tr);
    g_signal_connect (w, "unmap", G_CALLBACK (unmap), tr);
    g_signal_connect_after (w, "size-allocate", G_CALLBACK (allocate), tr);
    g_signal_connect (w, "style-updated", G_CALLBACK (style_changed), tr);
    g_signal_connect_after (w, "draw", G_CALLBACK (draw), tr);
    g_signal_connect (w, "notify::page", G_CALLBACK (select_page), tr);
    if (gtk_widget_get_mapped (w)) map (w,tr);
    return TRUE;
}
// The emission hook lives until process exit. Keep callbacks resident even if
// the GTK module list is updated during the lifetime of a notebook.
G_MODULE_EXPORT const gchar *g_module_check_init (GModule *m)
{
    g_module_make_resident (m);
    return NULL;
}
#include "../scroll/gtk3.h"
G_MODULE_EXPORT void gtk_module_init (gint *argc, gchar ***argv)
{
    static gboolean installed;
    if (installed || gtk_get_major_version () != 3 || gtk_get_minor_version () < 24 ||
        g_strcmp0 (g_getenv ("WINBAR_GTK3_MOTION"),"0")==0) return;
    installed=TRUE;
    trace = g_strcmp0 (g_getenv ("WINBOOK_TRACE"),"1")==0;
    if (trace) g_printerr ("BOOK init GTK %u\n",gtk_get_major_version ());
    GSettingsSchemaSource *src = g_settings_schema_source_get_default ();
    GSettingsSchema *a = src ? g_settings_schema_source_lookup (src,"org.gnome.desktop.a11y.interface",TRUE) : NULL;
    if (a && g_settings_schema_has_key (a, "reduced-motion")) {
        GSettings *pref = g_settings_new_full (a,NULL,NULL);
        read_motion (pref,NULL,NULL);
        g_signal_connect (pref,"changed::reduced-motion",G_CALLBACK(read_motion),NULL);
    }
    if (a) g_settings_schema_unref (a);
    gpointer klass = g_type_class_ref (GTK_TYPE_NOTEBOOK);
    guint id = g_signal_lookup ("switch-page",GTK_TYPE_NOTEBOOK);
    if (id) g_signal_add_emission_hook (id,0,bind,NULL,NULL);
    guint added = g_signal_lookup ("page-added",GTK_TYPE_NOTEBOOK);
    if (added)
        g_signal_add_emission_hook (added,0,meld_added,NULL,NULL);
    g_type_class_unref (klass);
    wheel_install();
}
