// SPDX-License-Identifier: GPL-3.0-or-later
// The existing AdwTabBar owns tab picking, scrolling, drag and drop,
// accessibility and its close actions. Only its preferred width changes.
extern int win_tab_width (int count, int pinned);
extern int win_tab_extent (gint64 elapsed, int from, int to);
extern double win_tab_opacity (gint64 elapsed, double from);

typedef struct {
  GtkWidget parent;
  GtkWidget *bar;
  int start, target, width, allocated;
  guint anchor;
  gint64 since;
  guint tick;
} WinTabSlot;
typedef GtkWidgetClass WinTabSlotClass;
static GType win_tab_slot_get_type (void);
G_DEFINE_FINAL_TYPE (WinTabSlot, win_tab_slot, GTK_TYPE_WIDGET)

static gboolean
win_tabs_motion (GtkWidget *widget)
{
  gboolean enabled = FALSE;
  GtkReducedMotion reduced = GTK_REDUCED_MOTION_NO_PREFERENCE;
  if (!gtk_widget_get_mapped (widget)) return FALSE;
  g_object_get (gtk_widget_get_settings (widget), "gtk-enable-animations", &enabled,
                "gtk-interface-reduced-motion", &reduced, NULL);
  return enabled && reduced != GTK_REDUCED_MOTION_REDUCE &&
         !adw_style_manager_get_high_contrast (adw_style_manager_get_for_display (gtk_widget_get_display (widget)));
}

static void
win_tab_slot_measure (GtkWidget *widget, GtkOrientation axis, int size,
                      int *minimum, int *natural, int *min_base, int *nat_base)
{
  WinTabSlot *s = (WinTabSlot *)widget;
  gtk_widget_measure (s->bar, axis, size, minimum, natural, min_base, nat_base);
  if (axis == GTK_ORIENTATION_HORIZONTAL)
    *natural = MAX (*minimum, s->width);
}
// Read only the tab strip, never the contents or text of a document.
// Honor normal manual scrolling. Re-anchor once when the available width changes.
static GtkWidget *
win_tabs_find_selected (GtkWidget *parent)
{
  for (GtkWidget *child = gtk_widget_get_first_child (parent); child;
       child = gtk_widget_get_next_sibling (child)) {
    GtkWidget *tab;
    if (!gtk_widget_get_visible (child)) continue;
    if ((gtk_widget_get_state_flags (child) & GTK_STATE_FLAG_SELECTED) &&
        g_str_equal (gtk_widget_get_css_name (child), "tab")) return child;
    tab = win_tabs_find_selected (child);
    if (tab) return tab;
  }
  return NULL;
}

static gboolean
win_tabs_anchor (GtkWidget *widget, GdkFrameClock *clock, gpointer data)
{
  WinTabSlot *s = (WinTabSlot *)widget;
  GtkWidget *tab, *box;
  GtkAdjustment *scroll;
  graphene_rect_t pos;
  double x, size, value;
  s->anchor = 0;
  if (!s->bar || !adw_tab_bar_get_is_overflowing (ADW_TAB_BAR (s->bar))) return G_SOURCE_REMOVE;
  tab = win_tabs_find_selected (s->bar);
  if (!tab) return G_SOURCE_REMOVE;
  box = gtk_widget_get_ancestor (tab, GTK_TYPE_SCROLLABLE);
  if (!box || !gtk_widget_compute_bounds (tab, box, &pos)) return G_SOURCE_REMOVE;
  scroll = gtk_scrollable_get_hadjustment (GTK_SCROLLABLE (box));
  if (!scroll) return G_SOURCE_REMOVE;
  value = gtk_adjustment_get_value (scroll);
  size = gtk_adjustment_get_page_size (scroll);
  x = pos.origin.x;
  if (x < 0 || x + pos.size.width > size) {
    double centered = value + x + (pos.size.width - size) / 2;
    gtk_adjustment_set_value (scroll, centered);
  }
  return G_SOURCE_REMOVE;
}

static void
win_tab_slot_allocate (GtkWidget *widget, int width, int height, int baseline)
{
  WinTabSlot *s = (WinTabSlot *)widget;
  gtk_widget_allocate (s->bar, width, height, baseline, NULL);
  if (width != s->allocated && !s->anchor && width > 0)
    s->anchor = gtk_widget_add_tick_callback (widget, win_tabs_anchor, NULL, NULL);
  s->allocated = width;
}
static void
win_tab_slot_dispose (GObject *obj)
{
  WinTabSlot *s = (WinTabSlot *)obj;
  g_clear_pointer (&s->bar, gtk_widget_unparent);
  G_OBJECT_CLASS (win_tab_slot_parent_class)->dispose (obj);
}
static void
win_tab_slot_class_init (WinTabSlotClass *klass)
{
  G_OBJECT_CLASS (klass)->dispose = win_tab_slot_dispose;
  klass->measure = win_tab_slot_measure;
  klass->size_allocate = win_tab_slot_allocate;
  gtk_widget_class_set_css_name (klass, "wintabslot");
  gtk_widget_class_set_accessible_role (klass, GTK_ACCESSIBLE_ROLE_PRESENTATION);
}
static void
win_tab_slot_init (WinTabSlot *self)
{
  gtk_widget_set_valign (GTK_WIDGET (self), GTK_ALIGN_END);
}

static gboolean
win_tab_resize_tick (GtkWidget *widget, GdkFrameClock *clock, gpointer data)
{
  WinTabSlot *s = (WinTabSlot *)widget;
  gint64 elapsed = gdk_frame_clock_get_frame_time (clock) - s->since;
  int next = win_tabs_motion (widget) ? win_tab_extent (elapsed, s->start, s->target) : s->target;
  if (next != s->width) {
    s->width = next;
    gtk_widget_queue_resize (widget);
  }
  if (next != s->target) return G_SOURCE_CONTINUE;
  s->tick = 0;
  return G_SOURCE_REMOVE;
}
static void
win_tab_count (AdwTabView *view, GParamSpec *pspec, WinTabSlot *s)
{
  GtkWidget *widget = GTK_WIDGET (s);
  int n = adw_tab_view_get_n_pages (view);
  int next = win_tab_width (n, adw_tab_view_get_n_pinned_pages (view));
  GdkFrameClock *clock = gtk_widget_get_frame_clock (widget);
  if (next == s->target) return;
  s->target = next;
  if (!clock || !n || !s->width || !win_tabs_motion (widget) ||
      adw_tab_view_get_is_transferring_page (view)) {
    if (s->tick) gtk_widget_remove_tick_callback (widget, s->tick);
    s->tick = 0;
    s->width = next;
    gtk_widget_queue_resize (widget);
    return;
  }
  s->start = s->width;
  s->since = gdk_frame_clock_get_frame_time (clock);
  if (!s->tick) s->tick = gtk_widget_add_tick_callback (widget, win_tab_resize_tick, NULL, NULL);
}

typedef struct {
  GWeakRef last;
  gint64 time;
  guint tick;
  double from;
} WinPage;
static void win_page_free (gpointer data)
{
  WinPage *p = data;
  g_weak_ref_clear (&p->last);
  g_free (p);
}
static void win_page_finish (GtkWidget *widget, WinPage *p)
{
  if (p->tick) {
    gtk_widget_remove_tick_callback (widget, p->tick);
    p->tick = 0;
    gtk_widget_set_opacity (widget, 1.0);
  }
}
static gboolean
win_page_tick (GtkWidget *widget, GdkFrameClock *clock, gpointer data)
{
  WinPage *p = data;
  gint64 dt = gdk_frame_clock_get_frame_time (clock) - p->time;
  if (dt >= 185000 || !win_tabs_motion (widget)) {
    p->tick = 0;
    gtk_widget_set_opacity (widget, 1.0);
    return G_SOURCE_REMOVE;
  }
  gtk_widget_set_opacity (widget, win_tab_opacity (dt, p->from));
  return G_SOURCE_CONTINUE;
}
static gboolean
win_page_input (GtkEventController *ctl, GdkEvent *event, WinPage *p)
{
  if (p->tick) {
    GdkEventType t = gdk_event_get_event_type (event);
    if (t == GDK_KEY_PRESS || t == GDK_BUTTON_PRESS || t == GDK_TOUCH_BEGIN || t == GDK_SCROLL)
      win_page_finish (gtk_event_controller_get_widget (ctl), p);
  }
  return GDK_EVENT_PROPAGATE;
}
static void
win_page_change (AdwTabView *view, GParamSpec *spec, WinPage *p)
{
  GtkWidget *widget = GTK_WIDGET (view);
  AdwTabPage *page = adw_tab_view_get_selected_page (view);
  g_autoptr (AdwTabPage) last = g_weak_ref_get (&p->last);
  GdkFrameClock *clock = gtk_widget_get_frame_clock (widget);
  if (last == page) return;
  g_weak_ref_set (&p->last, page);
  if (!page || !last || !clock || !win_tabs_motion (widget) || adw_tab_view_get_is_transferring_page (view)) {
    win_page_finish (widget, p);
    return;
  }
  // Never capture the prior document. Paint only the newly selected page.
  p->from = p->tick ? gtk_widget_get_opacity (widget) : .74;
  p->time = gdk_frame_clock_get_frame_time (clock);
  gtk_widget_set_opacity (widget, p->from);
  if (!p->tick) p->tick = gtk_widget_add_tick_callback (widget, win_page_tick, p, NULL);
}
static void
win_tabs_attach (AdwTabView *view, AdwTabBar *bar)
{
  GtkWidget *widget = GTK_WIDGET (view);
  GtkWidget *tabs = GTK_WIDGET (bar);
  GtkWidget *box = gtk_widget_get_parent (tabs);
  WinTabSlot *slot;
  WinPage *p;
  GtkEventController *input;
  GdkDisplay *display = gtk_widget_get_display (widget);
  if (!GTK_IS_BOX (box)) return;
  if (!g_object_get_data (G_OBJECT (display), "win-tabs-css")) {
    g_autoptr (GtkCssProvider) provider = gtk_css_provider_new ();
    gtk_css_provider_load_from_string (provider,
#include "win-tabs-style.inc"
      );
    gtk_style_context_add_provider_for_display (display, GTK_STYLE_PROVIDER (provider),
                                                GTK_STYLE_PROVIDER_PRIORITY_USER + 1);
    g_object_set_data (G_OBJECT (display), "win-tabs-css", GINT_TO_POINTER (1));
  }
  slot = g_object_new (win_tab_slot_get_type (), NULL);
  g_object_ref (tabs);
  gtk_box_remove (GTK_BOX (box), tabs);
  slot->bar = tabs;
  gtk_widget_set_parent (tabs, GTK_WIDGET (slot));
  gtk_box_prepend (GTK_BOX (box), GTK_WIDGET (slot));
  g_object_bind_property (tabs, "visible", slot, "visible", G_BINDING_SYNC_CREATE);
  g_object_unref (tabs);
  g_signal_connect_object (view, "notify::n-pages", G_CALLBACK (win_tab_count), slot, 0);
  g_signal_connect_object (view, "notify::n-pinned-pages", G_CALLBACK (win_tab_count), slot, 0);
  win_tab_count (view, NULL, slot);

  p = g_new0 (WinPage, 1);
  g_weak_ref_init (&p->last, adw_tab_view_get_selected_page (view));
  g_object_set_data_full (G_OBJECT (view), "win-tabs-page", p, win_page_free);
  g_signal_connect_after (view, "notify::selected-page", G_CALLBACK (win_page_change), p);
  g_signal_connect (view, "unmap", G_CALLBACK (win_page_finish), p);
  input = gtk_event_controller_legacy_new ();
  gtk_event_controller_set_propagation_phase (input, GTK_PHASE_CAPTURE);
  g_signal_connect (input, "event", G_CALLBACK (win_page_input), p);
  gtk_widget_add_controller (widget, input);
}

// Give the tabs their own row before they can push the caption buttons offscreen.
static void
win_tabs_compact (AdwBreakpoint *bp, GtkWidget *top)
{
  GtkWidget *head = gtk_widget_get_first_child (top);
  GtkWidget *strip = g_object_get_data (G_OBJECT (top), "tab-strip");
  if (gtk_widget_get_parent (strip) == top) return;
  g_object_ref (strip);
  adw_header_bar_remove (ADW_HEADER_BAR (head), strip);
  gtk_box_append (GTK_BOX (top), strip);
  g_object_unref (strip);
}
static void
win_tabs_wide (AdwBreakpoint *bp, GtkWidget *top)
{
  GtkWidget *head = gtk_widget_get_first_child (top);
  GtkWidget *strip = g_object_get_data (G_OBJECT (top), "tab-strip");
  if (gtk_widget_get_parent (strip) != top) return;
  g_object_ref (strip);
  gtk_box_remove (GTK_BOX (top), strip);
  adw_header_bar_pack_start (ADW_HEADER_BAR (head), strip);
  g_object_unref (strip);
}
// The application's style manager can differ from the portal preference.
static void
win_tabs_palette (AdwStyleManager *style, GParamSpec *spec, GtkWidget *top)
{
  if (!adw_style_manager_get_dark (style) && !adw_style_manager_get_high_contrast (style))
    gtk_widget_add_css_class (top, "win-light");
  else
    gtk_widget_remove_css_class (top, "win-light");
}

static void
win_tabs_layout (GtkWidget *window, AdwTabBar *bar)
{
  GtkWidget *strip = gtk_widget_get_parent (gtk_widget_get_parent (GTK_WIDGET (bar)));
  GtkWidget *head = gtk_widget_get_ancestor (strip, ADW_TYPE_HEADER_BAR);
  GtkWidget *top = gtk_widget_get_parent (head);
  GObject *bp = gtk_widget_get_template_child (window, G_OBJECT_TYPE (window), "win_compact");
  AdwStyleManager *style = adw_style_manager_get_for_display (gtk_widget_get_display (window));
  win_tabs_palette (style, NULL, top);
  g_signal_connect_object (style, "notify::dark", G_CALLBACK (win_tabs_palette), top, 0);
  g_signal_connect_object (style, "notify::high-contrast", G_CALLBACK (win_tabs_palette), top, 0);
  g_object_set_data (G_OBJECT (top), "tab-strip", strip);
  g_signal_connect_object (bp, "apply", G_CALLBACK (win_tabs_compact), top, 0);
  g_signal_connect_object (bp, "unapply", G_CALLBACK (win_tabs_wide), top, 0);
}
