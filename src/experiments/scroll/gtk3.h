// GTK 3.24 module. Handle a default scrolled-window wheel operation only
// after children and application handlers have had a chance to consume it.
#include "curve.h"
typedef struct {
    GtkAdjustment *adj;
    guint tick;
    double last;
    WheelCurve curve;
} WheelTrack;
static void wheel_free(gpointer p) {
    WheelTrack *s=p;
    g_clear_object(&s->adj);
    g_free(s);
}
static void wheel_cancel(GtkWidget *w, WheelTrack *s) {
    if (s->tick) gtk_widget_remove_tick_callback(w,s->tick);
    s->tick=0;
    s->curve=(WheelCurve){0};
    g_clear_object(&s->adj);
}
static gboolean wheel_frame(GtkWidget *w, GdkFrameClock *clock, gpointer data) {
    WheelTrack *s=data;
    if (!s->adj || !gtk_widget_get_mapped(w) ||
        s->adj!=gtk_scrolled_window_get_vadjustment(GTK_SCROLLED_WINDOW(w)) ||
        fabs(gtk_adjustment_get_value(s->adj)-s->last)>0.01) {
        s->tick=0;
        s->curve=(WheelCurve){0};
        g_clear_object(&s->adj);
        return G_SOURCE_REMOVE;
    }
    gint64 now=gdk_frame_clock_get_frame_time(clock);
    gboolean end=(now-s->curve.start)>=174000 || !enabled(w);
    s->last=end?s->curve.goal:wheel_at(s->curve,now);
    if (end) s->tick=0;
    // The value-changed handler can destroy its owner. Do not access the
    // track after emitting the signal.
    GtkAdjustment *adj=g_object_ref(s->adj);
    gtk_adjustment_set_value(adj,s->last);
    g_object_unref(adj);
    return end?G_SOURCE_REMOVE:G_SOURCE_CONTINUE;
}
static gboolean wheel_scroll(GtkWidget *w,GdkEventScroll *e,WheelTrack *s) {
    GdkDevice *device=gdk_event_get_source_device((GdkEvent*)e);
    if (!device || gdk_device_get_source(device)!=GDK_SOURCE_MOUSE ||
        (e->state & (GDK_CONTROL_MASK|GDK_MOD1_MASK|GDK_SHIFT_MASK|GDK_SUPER_MASK|GDK_BUTTON1_MASK)) ||
        !enabled(w)) {
        wheel_cancel(w,s); return FALSE;
    }
    double n=0;
    if(e->direction==GDK_SCROLL_UP)n=-1;
    else if(e->direction==GDK_SCROLL_DOWN)n=1;
    else if(e->direction==GDK_SCROLL_SMOOTH && e->delta_x==0)n=e->delta_y;
    if(!isfinite(n)||n==0 || fabs(n)>30)return FALSE;
    GtkScrolledWindow *sc=GTK_SCROLLED_WINDOW(w);
    GtkPolicyType v;
    gtk_scrolled_window_get_policy(sc,NULL,&v);
    if(v==GTK_POLICY_NEVER || v==GTK_POLICY_EXTERNAL)return FALSE;
    GtkAdjustment *a=gtk_scrolled_window_get_vadjustment(sc);
    double page=gtk_adjustment_get_page_size(a),lo=gtk_adjustment_get_lower(a);
    double hi=gtk_adjustment_get_upper(a)-page,here=gtk_adjustment_get_value(a);
    // A short or line-based range cannot display meaningful substeps.
    if(page<16 || hi-lo<2 || !isfinite(page+lo+hi+here))return FALSE;
    if(!s->tick || a!=s->adj || fabs(here-s->last)>0.01)wheel_cancel(w,s);
    if((n<0 && here<=lo) || (n>0 && here>=hi)) {wheel_cancel(w,s);return FALSE;}
    if(!s->adj)s->adj=g_object_ref(a);
    s->last=here;
    s->curve=wheel_step(s->curve,g_get_monotonic_time(),here,n*pow(page,2./3.),lo,hi);
    if(!s->tick)s->tick=gtk_widget_add_tick_callback(w,wheel_frame,s,NULL);
    return TRUE;
}
static gboolean wheel_mapped(GSignalInvocationHint *hint,guint n,const GValue *values,gpointer data) {
    GtkWidget *w=g_value_get_object(values);
    if(!GTK_IS_SCROLLED_WINDOW(w)||g_object_get_data(G_OBJECT(w),"winbar-wheel"))return TRUE;
    WheelTrack *s=g_new0(WheelTrack,1);
    g_object_set_data_full(G_OBJECT(w),"winbar-wheel",s,wheel_free);
    g_signal_connect(w,"scroll-event",G_CALLBACK(wheel_scroll),s);
    g_signal_connect(w,"unmap",G_CALLBACK(wheel_cancel),s);
    return TRUE;
}
static void wheel_install(void) {
    if(g_strcmp0(g_getenv("WINBAR_SMOOTH_WHEEL"),"0")==0)return;
    guint id=g_signal_lookup("map",GTK_TYPE_WIDGET);
    if(id)g_signal_add_emission_hook(id,0,wheel_mapped,NULL,NULL);
}
