// SPDX-License-Identifier: GPL-2.0-or-later
// The outgoing tree is GTK's last immutable render node, not a widget tree.
// The incoming page owns input and accessibility throughout the transition.
typedef struct {
    double a_scale, b_scale, a_alpha, b_alpha, a_y, b_y;
} HubDepth;
extern HubDepth hub_depth_at (guint mode,gint64 elapsed);
extern gint64 hub_time_span (guint mode);

typedef struct {
    AdwBin parent;
    GskRenderNode *last,*previous;
    guint tick,kind,serial,layers;
    int width,height,page,top,previous_top;
    gint64 origin;
    gboolean trace;
} WinScene;
typedef struct { AdwBinClass parent; } WinSceneClass;
static GType win_scene_get_type (void);
G_DEFINE_TYPE (WinScene,win_scene,ADW_TYPE_BIN)

static gboolean
scene_enabled (GtkWidget *w)
{
    gboolean enabled=FALSE;
    GtkReducedMotion reduced=GTK_REDUCED_MOTION_NO_PREFERENCE;
    g_object_get (gtk_widget_get_settings (w),"gtk-enable-animations",&enabled,
                  "gtk-interface-reduced-motion",&reduced,NULL);
    return enabled && reduced!=GTK_REDUCED_MOTION_REDUCE &&
           !adw_style_manager_get_high_contrast (adw_style_manager_get_for_display (gtk_widget_get_display (w)));
}

static void
scene_stop (WinScene *s)
{
    if (s->tick) gtk_widget_remove_tick_callback (GTK_WIDGET (s),s->tick);
    s->tick=0;
    s->origin=0;
    s->previous_top=0;
    s->kind=0;
    s->layers=0;
    g_clear_pointer (&s->previous,gsk_render_node_unref);
}

static void
scene_unmap (GtkWidget *w)
{
    WinScene *s=(WinScene*)w;
    scene_stop (s);
    g_clear_pointer (&s->last,gsk_render_node_unref);
    s->top=0;
    GTK_WIDGET_CLASS (win_scene_parent_class)->unmap (w);
}

static void
scene_dispose (GObject *obj)
{
    WinScene *s=(WinScene*)obj;
    scene_stop (s);
    g_clear_pointer (&s->last,gsk_render_node_unref);
    G_OBJECT_CLASS (win_scene_parent_class)->dispose (obj);
}

static gboolean
scene_tick (GtkWidget *w,GdkFrameClock *clock,gpointer data)
{
    WinScene *s=(WinScene*)w;
    if (!s->origin) s->origin=gdk_frame_clock_get_frame_time (clock);
    gtk_widget_queue_draw (w);
    return G_SOURCE_CONTINUE;
}

// Clip out the actual top strip. Neither the window controls nor the sidebar
// should move, even when a panel installs its own header or the UI is RTL.
static int
scene_header (GtkWidget *w,GtkWidget *scene)
{
    if (!gtk_widget_get_mapped (w)) return 0;
    if (ADW_IS_HEADER_BAR (w)) {
        graphene_rect_t r;
        if (gtk_widget_compute_bounds (w,scene,&r) && r.origin.y<12 && r.size.height>0)
            return (int)(r.origin.y+r.size.height+0.5);
        return 0;
    }
    for (GtkWidget *p=gtk_widget_get_first_child (w);p;p=gtk_widget_get_next_sibling (p)) {
        int y=scene_header (p,scene);
        if (y) return y;
    }
    return 0;
}

static void
scene_part (GtkSnapshot *out,GskRenderNode *page,double opacity,double scale,
            double dy,float x,float y,const graphene_rect_t *source)
{
    if (!page || opacity<=0) return;
    gtk_snapshot_save (out);
    gtk_snapshot_translate (out,&GRAPHENE_POINT_INIT ((1.-scale)*x,dy+(1.-scale)*y));
    if (scale!=1.) gtk_snapshot_scale (out,scale,scale);
    // Clip in source space too. A viewport clip alone would move a second
    // copy of the title buttons into view as the page slides from below.
    gtk_snapshot_push_clip (out,source);
    if (opacity<1.) gtk_snapshot_push_opacity (out,opacity);
    gtk_snapshot_append_node (out,page);
    if (opacity<1.) gtk_snapshot_pop (out);
    gtk_snapshot_pop (out);
    gtk_snapshot_restore (out);
}

static void
scene_snapshot (GtkWidget *w,GtkSnapshot *out)
{
    WinScene *s=(WinScene*)w;
    GtkSnapshot *stage=gtk_snapshot_new ();
    GTK_WIDGET_CLASS (win_scene_parent_class)->snapshot (w,stage);
    GskRenderNode *now=gtk_snapshot_free_to_node (stage);
    if (!now) {
        scene_stop (s);
        g_clear_pointer (&s->last,gsk_render_node_unref);
        s->top=0;
        return;
    }
    int width=gtk_widget_get_width (w),height=gtk_widget_get_height (w);
    gint64 t=0;
    if (s->kind) {
        GdkFrameClock *clock=gtk_widget_get_frame_clock (w);
        if (clock && !s->origin) s->origin=gdk_frame_clock_get_frame_time (clock);
        if (clock) t=MAX (0,gdk_frame_clock_get_frame_time (clock)-s->origin);
        if (!clock || s->width!=width || s->height!=height || !scene_enabled (w) ||
            t>=hub_time_span (s->kind)) {
            if (s->trace) g_print ("DEPTH end %u %u %" G_GINT64_FORMAT " %d %d\n",
                                   s->serial,s->kind,t,width,height);
            scene_stop (s);
        }
    }
    if (s->kind || !s->top || width!=s->width || height!=s->height) {
        int top=scene_header (adw_bin_get_child (ADW_BIN (s)),w);
        s->top=CLAMP (top?top:46,0,MAX (height-1,0));
    }
    s->width=width;s->height=height;
    g_clear_pointer (&s->last,gsk_render_node_unref);
    if (!s->kind) {
        s->last=now;
        gtk_snapshot_append_node (out,now);
        return;
    }
    int top=s->top;
    graphene_rect_t src=GRAPHENE_RECT_INIT (0,s->previous_top,width,height-s->previous_top);
    graphene_rect_t dst=GRAPHENE_RECT_INIT (0,top,width,height-top);
    HubDepth v=hub_depth_at (s->kind,t);
    GtkSnapshot *frame=gtk_snapshot_new ();
    gtk_snapshot_push_clip (frame,&GRAPHENE_RECT_INIT (0,0,width,top));
    gtk_snapshot_append_node (frame,now);
    gtk_snapshot_pop (frame);
    gtk_snapshot_push_clip (frame,&dst);
    scene_part (frame,s->previous,v.a_alpha,v.a_scale,v.a_y,width*.5f,(height+s->previous_top)*.5f,&src);
    scene_part (frame,now,v.b_alpha,v.b_scale,v.b_y,width*.5f,(height+top)*.5f,&dst);
    gtk_snapshot_pop (frame);
    GskRenderNode *made=gtk_snapshot_free_to_node (frame);
    gtk_snapshot_append_node (out,made?made:now);
    if (v.a_alpha<=0.) {
        g_clear_pointer (&s->previous,gsk_render_node_unref);
        s->layers=0;
    }
    // A rapid third redirect cannot grow a chain of retained display lists.
    if (made && s->layers<3) {
        s->last=made;
        gsk_render_node_unref (now);
    } else {
        s->last=now;
        if (made)gsk_render_node_unref (made);
        s->layers=0;
    }
    if (s->trace)g_print ("DEPTH frame %u %u %" G_GINT64_FORMAT " %d %d %d %.8f %.8f %.8f %.8f %.4f %.4f %u\n",
                         s->serial,s->kind,t,width,height,top,
                         v.a_scale,v.b_scale,v.a_alpha,v.b_alpha,v.a_y,v.b_y,s->previous!=NULL);
}

static void
win_scene_class_init (WinSceneClass *klass)
{
    GTK_WIDGET_CLASS (klass)->snapshot=scene_snapshot;
    GTK_WIDGET_CLASS (klass)->unmap=scene_unmap;
    G_OBJECT_CLASS (klass)->dispose=scene_dispose;
}
static void
win_scene_init (WinScene *s)
{
    s->page=-1;
    s->trace=g_strcmp0 (g_getenv ("WIN_SETTINGS_DEPTH_TRACE"),"1")==0;
    gtk_widget_add_css_class (GTK_WIDGET (s),"hub-scene");
    gtk_widget_set_overflow (GTK_WIDGET (s),GTK_OVERFLOW_HIDDEN);
}

static void
hub_transition (CcWindow *self,int next,gboolean returning,gboolean sidebar)
{
    WinHome *h=&self->hub;
    WinScene *s=(WinScene*)h->scene;
    int from=s->page;
    if (from==next) return;
    s->page=next;
    guint kind=returning?(from>=11?3:4):(!sidebar&&next>=11?2:1);
    gboolean active=from>=0 && s->last && gtk_widget_get_mapped (h->scene) &&
        !adw_navigation_split_view_get_collapsed (self->split_view) &&
        scene_enabled (h->scene);
    if (s->trace)g_print ("DEPTH change %u %u %d %d %u %u\n",++s->serial,kind,from,next,active,s->tick!=0);
    guint layers=s->layers;
    scene_stop (s);
    s->previous_top=s->top;
    s->top=0;
    if (!active)return;
    s->kind=kind;
    s->layers=layers+1;
    s->previous=g_steal_pointer (&s->last);
    s->tick=gtk_widget_add_tick_callback (h->scene,scene_tick,NULL,NULL);
    gtk_widget_queue_draw (h->scene);
}
