// SPDX-License-Identifier: GPL-2.0-or-later
// Integrated into CcWindow. The built-in loader, search model, settings
// permissions and every individual panel still belong to GNOME Settings.
#define TXT(zh,en) (g_str_has_prefix (g_get_language_names ()[0], "zh") ? (zh) : (en))
typedef struct { const char *zh, *en, *icon; } HubTitle;
static const HubTitle pages[] = {
    {"主页","Home","home"}, {"系统","System","system"},
    {"蓝牙和其他设备","Bluetooth & devices","bluetooth-devices"},
    {"网络和 Internet","Network & internet","network-internet"},
    {"个性化","Personalization","personalization"}, {"应用","Apps","apps"},
    {"账户","Accounts","accounts"}, {"时间和语言","Time & language","time-language"},
    {"辅助功能","Accessibility","accessibility"}, {"隐私和安全性","Privacy & security","security-privacy"},
    {"所有设置","All settings",NULL}
};
typedef struct { int category; const char *id; const char *icon; } HubPanel;
static const HubPanel panels[] = {
    {1,"display","video-display-symbolic"}, {1,"sound","audio-volume-high-symbolic"},
    {1,"notifications","preferences-system-notifications-symbolic"}, {1,"power","battery-good-symbolic"},
    {1,"multitasking","view-grid-symbolic"}, {1,"color","preferences-color-symbolic"},
    {1,"wellbeing","alarm-symbolic"}, {1,"system","preferences-system-symbolic"},
    {1,"about","help-about-symbolic"}, {2,"bluetooth","bluetooth-active-symbolic"},
    {2,"printers","printer-symbolic"}, {2,"mouse","input-mouse-symbolic"},
    {2,"wacom","input-tablet-symbolic"}, {2,"keyboard","input-keyboard-symbolic"},
    {3,"wifi","network-wireless-symbolic"}, {3,"network","network-wired-symbolic"},
    {3,"wwan","network-cellular-signal-good-symbolic"}, {3,"sharing","folder-publicshare-symbolic"},
    {4,"background","preferences-desktop-wallpaper-symbolic"},
    {5,"applications","view-app-grid-symbolic"}, {5,"search","edit-find-symbolic"},
    {6,"users","avatar-default-symbolic"}, {6,"online-accounts","goa-panel-symbolic"},
    {7,"datetime","preferences-system-time-symbolic"}, {7,"region","preferences-desktop-locale-symbolic"},
    {8,"universal-access","preferences-desktop-accessibility-symbolic"},{9,"privacy","changes-prevent-symbolic"}
};
static const char *hub_title (int index) { return TXT (pages[index].zh, pages[index].en); }
static int hub_number (const char *id)
{
    for (guint i=0; i<G_N_ELEMENTS (panels); i++)
        if (g_strcmp0 (id, panels[i].id) == 0) return 100 + i;
    return -1;
}
static gboolean hub_lookup (CcWindow *self, int page, GtkTreeIter *iter)
{
    CcPanelVisibility visibility;
    if (page < 100 || page >= (int) G_N_ELEMENTS (panels) + 100 ||
        !find_iter_for_panel_id (self, panels[page-100].id, iter)) return FALSE;
    gtk_tree_model_get (GTK_TREE_MODEL (self->store), iter, COL_VISIBILITY,&visibility,-1);
    return visibility != CC_PANEL_HIDDEN;
}
static void home_navigate (CcWindow *self, int page, gboolean history);
static GtkWidget *style_h (GtkWidget *widget, const char *name)
{
    if (name) gtk_widget_add_css_class (widget, name);
    return widget;
}
static GtkWidget *hbox (int n) { return gtk_box_new (GTK_ORIENTATION_HORIZONTAL,n); }
static GtkWidget *vbox (int n) { return gtk_box_new (GTK_ORIENTATION_VERTICAL,n); }
static GtkWidget *append_h (GtkWidget *box, GtkWidget *child)
{
    gtk_box_append (GTK_BOX (box),child);
    return child;
}
static GtkWidget *grow_h (GtkWidget *child)
{
    gtk_widget_set_hexpand (child,TRUE);
    return child;
}
static GtkWidget *hlabel (const char *text, const char *name)
{
    GtkLabel *l = GTK_LABEL (gtk_label_new (text));
    gtk_label_set_xalign (l,0);
    gtk_label_set_ellipsize (l,PANGO_ELLIPSIZE_END);
    return style_h (GTK_WIDGET (l),name);
}
static GtkWidget *hsymbol (const char *name, int size)
{
    GtkIconTheme *theme = gtk_icon_theme_get_for_display (gdk_display_get_default ());
    GtkWidget *icon = gtk_image_new_from_icon_name (gtk_icon_theme_has_icon (theme,name) ? name : "emblem-system-symbolic");
    gtk_image_set_pixel_size (GTK_IMAGE (icon),size);
    return icon;
}
static GBytes *hub_art (const char *id)
{
#include "art.inc"
    return NULL;
}
static GtkWidget *hub_icon (int page, int size)
{
    const char *id = pages[page].icon;
    if (!id) return hsymbol ("view-list-symbolic", size);
    g_autoptr(GBytes) bytes = hub_art (id);
    g_autoptr(GInputStream) in = g_memory_input_stream_new_from_bytes (bytes);
    g_autoptr(GdkPixbuf) p = gdk_pixbuf_new_from_stream_at_scale (in,size*2,size*2,TRUE,NULL,NULL);
    if (!p) return hsymbol ("emblem-system-symbolic",size);
    g_autoptr(GdkTexture) paint = gdk_texture_new_for_pixbuf (p);
    GtkWidget *image = gtk_image_new_from_paintable (GDK_PAINTABLE (paint));
    gtk_image_set_pixel_size (GTK_IMAGE (image),size);
    return image;
}
static void hub_error (CcWindow *self, const char *message)
{
    AdwDialog *d=adw_alert_dialog_new (TXT ("无法打开","Unable to open"),message);
    adw_alert_dialog_add_response (ADW_ALERT_DIALOG (d),"close",TXT ("关闭","Close"));
    adw_dialog_present (d,GTK_WIDGET (self));
}
static void hub_click (GtkButton *button, CcWindow *self)
{
    int page=GPOINTER_TO_INT (g_object_get_data (G_OBJECT (button),"win-destination"));
    if (page >= 0) {
        home_navigate (self,page,TRUE);
        return;
    }
    g_autoptr(GError) error=NULL;
    g_autoptr(GAppLaunchContext) context=G_APP_LAUNCH_CONTEXT (gdk_display_get_app_launch_context (gtk_widget_get_display (GTK_WIDGET (button))));
    if (page == -2) {
        g_autoptr(GDesktopAppInfo) app=g_desktop_app_info_new ("local.winbar.TaskbarSettings.desktop");
        if (!app) { hub_error (self,TXT ("未找到任务栏设置","Taskbar settings not found")); return; }
        g_app_info_launch (G_APP_INFO (app),NULL,context,&error);
    } else if (page == -3) {
        g_autofree char *uri=g_filename_to_uri (g_get_home_dir (),NULL,NULL);
        g_app_info_launch_default_for_uri (uri,context,&error);
    }
    if (error) hub_error (self,error->message);
}
static GtkWidget *hub_button (CcWindow *self, int page, GtkWidget *child, const char *name)
{
    GtkWidget *button=style_h (gtk_button_new (),name);
    gtk_button_set_child (GTK_BUTTON (button),child);
    g_object_set_data (G_OBJECT (button),"win-destination",GINT_TO_POINTER (page));
    g_signal_connect_object (button,"clicked",G_CALLBACK (hub_click),self,0);
    return button;
}
static GtkWidget *hcard (GtkWidget *box)
{
    return append_h (box,style_h (vbox (0),"hub-card"));
}
static GtkWidget *hcaption (GtkWidget *card,const char *heading,const char *sub)
{
    GtkWidget *text=append_h (card,style_h (vbox (7),"hub-caption"));
    append_h (text,hlabel (heading,"hub-title"));
    if (sub) append_h (text,hlabel (sub,"hub-sub"));
    return text;
}
static GtkWidget *hub_line (CcWindow *self,int page,const char *name,const char *desc,const char *symbol)
{
    GtkWidget *line=hbox (16);
    GtkWidget *text=vbox (2);
    append_h (line,hsymbol (symbol,20));
    gtk_widget_set_valign (text,GTK_ALIGN_CENTER);
    append_h (line,grow_h (text));
    append_h (text,hlabel (name,NULL));
    if (desc && *desc) append_h (text,hlabel (desc,"hub-sub"));
    append_h (line,hsymbol ("go-next-symbolic",14));
    GtkWidget *btn=hub_button (self,page,line,"hub-row");
    gtk_accessible_update_property (GTK_ACCESSIBLE (btn),GTK_ACCESSIBLE_PROPERTY_LABEL,name,-1);
    if (desc && *desc) gtk_widget_set_tooltip_text (btn,desc);
    return btn;
}
static gboolean add_panel_line (CcWindow *self,GtkWidget *card,int page,gboolean details)
{
    GtkTreeIter iter;
    if (!hub_lookup (self,page,&iter)) return FALSE;
    g_autofree char *name=NULL,*desc=NULL;
    gtk_tree_model_get (GTK_TREE_MODEL (self->store), &iter,COL_NAME,&name,COL_DESCRIPTION,&desc,-1);
    append_h (card,hub_line (self,page,name,details?desc:NULL,panels[page-100].icon));
    return TRUE;
}
static void hub_usage (GObject *obj, GAsyncResult *result, gpointer data)
{
    g_autoptr(GtkWidget) label=GTK_WIDGET (data);
    g_autoptr(GFileInfo) info=g_file_query_filesystem_info_finish (G_FILE (obj),result,NULL);
    guint64 size=info?g_file_info_get_attribute_uint64 (info,G_FILE_ATTRIBUTE_FILESYSTEM_SIZE):0;
    guint64 avail=info?g_file_info_get_attribute_uint64 (info,G_FILE_ATTRIBUTE_FILESYSTEM_FREE):0;
    GtkWidget *box=gtk_widget_get_parent (label);
    if (!box) return;
    if (!size || avail > size || !g_file_info_has_attribute (info,G_FILE_ATTRIBUTE_FILESYSTEM_FREE)) {
        gtk_label_set_text (GTK_LABEL (label),TXT ("无法读取容量","Storage unavailable"));
        return;
    }
    g_autofree char *a=g_format_size (avail), *b=g_format_size (size);
    g_autofree char *str=g_strdup_printf (TXT ("%s 可用，共 %s","%s free of %s"),a,b);
    gtk_label_set_text (GTK_LABEL (label),str);
    GtkProgressBar *bar=GTK_PROGRESS_BAR (gtk_widget_get_next_sibling (label));
    gtk_progress_bar_set_fraction (bar,1.-(double)avail/size);
}
// A late background read must never replace a newer theme preview.
typedef struct { GWeakRef widget; guint generation; } HubPreview;
static void preview_free (HubPreview *job)
{
    g_weak_ref_clear (&job->widget);
    g_free (job);
}
static void preview_loaded (GObject *obj,GAsyncResult *result,gpointer data)
{
    HubPreview *job=data;
    g_autoptr(GtkWidget) pic=g_weak_ref_get (&job->widget);
    g_autoptr(GdkPixbuf) preview=g_task_propagate_pointer (G_TASK (result),NULL);
    if (pic && preview && GPOINTER_TO_UINT (g_object_get_data (G_OBJECT (pic),"generation"))==job->generation) {
        g_autoptr(GdkTexture) texture=gdk_texture_new_for_pixbuf (preview);
        gtk_picture_set_paintable (GTK_PICTURE (pic),GDK_PAINTABLE (texture));
    }
    preview_free (job);
}
static void preview_work (GTask *task,gpointer file,gpointer data,GCancellable *cancel)
{
    // No GTK object on this worker. Share one small texture per window.
    g_autoptr(GFileInputStream) in=g_file_read (file,cancel,NULL);
    GdkPixbuf *bitmap=in?gdk_pixbuf_new_from_stream_at_scale (G_INPUT_STREAM (in),640,360,TRUE,cancel,NULL):NULL;
    g_task_return_pointer (task,bitmap,bitmap?g_object_unref:NULL);
}
static void preview_update (GtkWidget *pic)
{
    GSettings *bg=g_object_get_data (G_OBJECT (pic),"desktop-background");
    gboolean dark=adw_style_manager_get_dark (adw_style_manager_get_default ());
    g_autofree char *uri=g_settings_get_string (bg,dark?"picture-uri-dark":"picture-uri");
    guint token=1+GPOINTER_TO_UINT (g_object_get_data (G_OBJECT (pic),"generation"));
    g_object_set_data (G_OBJECT (pic),"generation",GUINT_TO_POINTER (token));
    if (g_str_has_prefix (uri,"file:///")) {
        g_autoptr(GFile) file=g_file_new_for_uri (uri);
        HubPreview *job=g_new0 (HubPreview,1);
        job->generation=token;
        g_weak_ref_init (&job->widget,pic);
        g_autoptr(GTask) task=g_task_new (file,NULL,preview_loaded,job);
        g_task_set_priority (task,G_PRIORITY_LOW);
        g_task_run_in_thread (task,preview_work);
    } else gtk_picture_set_paintable (GTK_PICTURE (pic),NULL);
}
static GtkWidget *hub_wall (void)
{
    GSettings *bg=g_settings_new ("org.gnome.desktop.background");
    GtkWidget *pic=g_object_ref_sink (gtk_picture_new ());
    g_object_set_data_full (G_OBJECT (pic),"desktop-background",bg,g_object_unref);
    g_signal_connect_object (adw_style_manager_get_default (),"notify::dark",G_CALLBACK (preview_update),pic,G_CONNECT_SWAPPED);
    g_signal_connect_object (bg,"changed::picture-uri",G_CALLBACK (preview_update),pic,G_CONNECT_SWAPPED);
    g_signal_connect_object (bg,"changed::picture-uri-dark",G_CALLBACK (preview_update),pic,G_CONNECT_SWAPPED);
    preview_update (pic);
    return pic;
}
static GtkWidget *preview_frame (CcWindow *self,int w,int h)
{
    GtkWidget *holder=gtk_overlay_new ();
    GtkWidget *frame=hbox (0);
    gtk_widget_set_size_request (frame,w,h);
    gtk_overlay_set_child (GTK_OVERLAY (holder),frame);
    GtkWidget *pic=style_h (gtk_picture_new (),"hub-screen");
    gtk_picture_set_can_shrink (GTK_PICTURE (pic),TRUE);
    gtk_picture_set_content_fit (GTK_PICTURE (pic),GTK_CONTENT_FIT_COVER);
    gtk_widget_set_overflow (pic,GTK_OVERFLOW_HIDDEN);
    if (!self->hub.wall) self->hub.wall=hub_wall ();
    g_object_bind_property (self->hub.wall,"paintable",pic,"paintable",G_BINDING_SYNC_CREATE);
    gtk_overlay_add_overlay (GTK_OVERLAY (holder),pic);
    gtk_widget_set_valign (holder,GTK_ALIGN_CENTER);
    return holder;
}
static void hub_network (GNetworkMonitor *monitor,gboolean online,GtkLabel *label)
{
    gtk_label_set_text (label,online?TXT ("已连接","Connected"):TXT ("未连接","Not connected"));
}
static void hub_colors (CcWindow *self)
{
    AdwStyleManager *mgr=adw_style_manager_get_for_display (gtk_widget_get_display (GTK_WIDGET (self)));
    if (adw_style_manager_get_high_contrast (mgr))
        gtk_widget_add_css_class (GTK_WIDGET (self),"p-contrast");
    else gtk_widget_remove_css_class (GTK_WIDGET (self),"p-contrast");
    if (adw_style_manager_get_dark (mgr) || adw_style_manager_get_high_contrast (mgr))
        gtk_widget_remove_css_class (GTK_WIDGET (self),"win-day");
    else
        gtk_widget_add_css_class (GTK_WIDGET (self),"win-day");
}
static void hub_size (CcWindow *self)
{
    WinHome *h=&self->hub;
    if (h->disposing || !h->ready || (!h->columns && !h->hero)) return;
    int width, height;
    gtk_window_get_default_size (GTK_WINDOW (self),&width,&height);
    int dpi=96*1024;
    g_object_get (gtk_widget_get_settings (GTK_WIDGET (self)),"gtk-xft-dpi",&dpi,NULL);
    double scale=MAX (1., dpi/(96.*1024));
    int avail=width-(adw_navigation_split_view_get_collapsed (self->split_view)?0:306)-46;
    gboolean two=hub_two_columns (avail,scale);
    if (h->columns) gtk_orientable_set_orientation (GTK_ORIENTABLE (h->columns),two?GTK_ORIENTATION_HORIZONTAL:GTK_ORIENTATION_VERTICAL);
    if (h->columns) gtk_box_set_homogeneous (GTK_BOX (h->columns),two);
    if (h->net) gtk_widget_set_visible (h->net,avail>=486*scale);
    if (h->hero) gtk_widget_set_visible (h->hero,avail>=310);
}
static gboolean scheme_from (GValue *out,GVariant *val,gpointer data)
{
    const char *v=g_variant_get_string (val,NULL);
    g_value_set_uint (out,g_str_equal (v,"prefer-dark")?1:0);
    return TRUE;
}
static GVariant *scheme_to (const GValue *value,const GVariantType *type,gpointer data)
{
    return g_variant_new_string (g_value_get_uint (value)==1?"prefer-dark":"default");
}
static void hub_personalize (CcWindow *self,GtkWidget *parent)
{
    GtkWidget *card=hcard (parent);
    GtkWidget *title=hcaption (card,hub_title (4),NULL);
    GtkWidget *preview=hub_button (self,hub_number ("background"),preview_frame (self,123,92),"hub-preview");
    gtk_widget_set_tooltip_text (preview,TXT ("更改桌面背景","Change desktop background"));
    append_h (title,preview);
    GtkWidget *line=append_h (card,style_h (hbox (10),"hub-color"));
    append_h (line,hsymbol ("preferences-color-symbolic",19));
    append_h (line,grow_h (hlabel (TXT ("颜色模式","Color mode"),NULL)));
    const char *options[]={TXT ("浅色","Light"),TXT ("深色","Dark"),NULL};
    GtkWidget *picker=append_h (line,gtk_drop_down_new_from_strings (options));
    gtk_widget_set_valign (picker,GTK_ALIGN_CENTER);
    gtk_accessible_update_property (GTK_ACCESSIBLE (picker),GTK_ACCESSIBLE_PROPERTY_LABEL,TXT ("颜色模式","Color mode"),-1);
    g_settings_bind_with_mapping (self->hub.appearance,"color-scheme",picker,"selected",
                                   G_SETTINGS_BIND_DEFAULT,scheme_from,scheme_to,NULL,NULL);
    append_h (card,hub_line (self,hub_number ("background"),TXT ("背景和外观","Background & appearance"),NULL,"preferences-desktop-wallpaper-symbolic"));
}
static GtkWidget *hub_device_banner (CcWindow *self,GtkWidget *parent,gboolean system)
{
    WinHome *h=&self->hub;
    GtkWidget *hero=append_h (parent,style_h (hbox (12),"hub-device"));
    h->hero=append_h (hero,style_h (preview_frame (self,118,66),"hub-computer"));
    GtkWidget *device=vbox (3);
    gtk_widget_set_valign (device,GTK_ALIGN_CENTER);
    append_h (device,hlabel (g_get_host_name (),"hub-machine"));
    g_autofree char *os=g_get_os_info (G_OS_INFO_KEY_NAME);
    append_h (device,hlabel (os?os:"Linux","hub-sub"));
    append_h (device,hlabel (system ? TXT ("系统信息","About") : TXT ("关于本机","About this PC"),"hub-link"));
    GtkWidget *about=append_h (hero,grow_h (hub_button (self,hub_number ("about"),device,"hub-plain")));
    gtk_widget_set_valign (about,GTK_ALIGN_CENTER);
    return hero;
}
static void hub_home (CcWindow *self,GtkWidget *parent)
{
    WinHome *h=&self->hub;
    GtkWidget *hero=hub_device_banner (self,parent,FALSE);
    GtkTreeIter iter;
    int netid=hub_lookup (self,hub_number ("network"),&iter)?hub_number ("network"):3;
    GtkWidget *net=hbox (14);
    append_h (net,hub_icon (3,24));
    GtkWidget *state=append_h (net,vbox (3));
    append_h (state,hlabel (hub_title (3),"hub-bold"));
    GtkWidget *label=append_h (state,hlabel ("","hub-sub"));
    GNetworkMonitor *monitor=g_network_monitor_get_default ();
    hub_network (monitor,g_network_monitor_get_network_available (monitor),GTK_LABEL (label));
    g_signal_connect_object (monitor,"network-changed",G_CALLBACK (hub_network),label,0);
    h->net=append_h (hero,hub_button (self,netid,net,"hub-plain"));
    gtk_widget_set_valign (h->net,GTK_ALIGN_CENTER);
    h->columns=append_h (parent,hbox (10));
    GtkWidget *left=append_h (h->columns,grow_h (vbox (9)));
    GtkWidget *right=append_h (h->columns,grow_h (vbox (9)));
    GtkWidget *rec=hcard (left);
    hcaption (rec,TXT ("推荐的设置","Recommended settings"),TXT ("最近和常用的设置","Recent and commonly used settings"));
    int choices[]={h->route.recent[0],h->route.recent[1],h->route.recent[2],100,101,102,111,113};
    int num=0;
    for (guint i=0; i<G_N_ELEMENTS (choices) && num<3; i++) {
        gboolean dup=FALSE;
        for (guint j=0;j<i;j++) if (choices[i]==choices[j]) dup=TRUE;
        if (!dup && add_panel_line (self,rec,choices[i],FALSE)) ++num;
    }
    hub_personalize (self,left);
    GtkWidget *disk=hcard (right);
    GtkWidget *block=append_h (disk,style_h (vbox (12),"hub-caption"));
    append_h (block,style_h (hsymbol ("drive-harddisk-symbolic",29),"hub-link"));
    gtk_widget_set_halign (gtk_widget_get_first_child (block),GTK_ALIGN_START);
    append_h (block,hlabel (TXT ("本地存储","Local storage"),"hub-title"));
    append_h (block,hlabel (TXT ("主文件夹所在分区","Volume containing your home folder"),"hub-sub"));
    GtkWidget *usage=append_h (block,hlabel ("…",NULL));
    append_h (block,gtk_progress_bar_new ());
    g_autoptr(GFile) dir=g_file_new_for_path (g_get_home_dir ());
    g_file_query_filesystem_info_async (dir,"filesystem::size,filesystem::free",G_PRIORITY_DEFAULT,NULL,hub_usage,g_object_ref (usage));
    append_h (disk,hub_line (self,-3,TXT ("打开主文件夹","Open home folder"),NULL,"user-home-symbolic"));
    GtkWidget *user=hcard (right);
    GtkWidget *info=append_h (user,style_h (vbox (12),"hub-caption"));
    GtkWidget *avatar=append_h (info,hub_icon (6,30));
    gtk_widget_set_halign (avatar,GTK_ALIGN_START);
    append_h (info,hlabel (TXT ("账户设置","Account settings"),"hub-title"));
    append_h (info,hlabel (TXT ("管理本地用户和在线账户","Manage local users and online accounts"),"hub-sub"));
    add_panel_line (self,user,hub_number ("users"),FALSE);
    add_panel_line (self,user,hub_number ("online-accounts"),FALSE);
    GtkWidget *custom=hcard (right);
    append_h (custom,hub_line (self,self->hub.preferences?11:-2,TXT ("任务栏设置","Taskbar settings"),NULL,"view-more-horizontal-symbolic"));
    hub_size (self);
}
static void hub_category (CcWindow *self,GtkWidget *parent,int category)
{
    if (category==1) {
        GtkTreeIter about;
        if (hub_lookup (self,hub_number("about"),&about)){
            GtkWidget *banner=hub_device_banner (self,parent,TRUE);
            gtk_widget_set_margin_bottom (banner,18);
            hub_size (self);
        }
    }
    if (category==4) {
        hub_personalize (self,parent);
        GtkWidget *card=hcard (parent);
        if (self->hub.preferences)
            append_h (card,hub_line (self,12,TXT ("开始","Start"),TXT ("布局、文件夹和快捷方式","Layout, folders and shortcuts"),"view-grid-symbolic"));
        append_h (card,hub_line (self,self->hub.preferences?11:-2,TXT ("任务栏","Taskbar"),TXT ("对齐方式、通知区域和任务栏行为","Alignment, system tray and taskbar behaviors"),"view-more-horizontal-symbolic"));
        return;
    }
    if (category==10) {
        GtkTreeModel *model=GTK_TREE_MODEL (self->store);
        GtkTreeIter iter;
        GtkWidget *card=hcard (parent);
        gboolean valid=gtk_tree_model_get_iter_first (model,&iter);
        while (valid) {
            g_autofree char *id=NULL;
            gtk_tree_model_get (model,&iter,COL_ID,&id,-1);
            add_panel_line (self,card,hub_number (id),TRUE);
            valid=gtk_tree_model_iter_next (model,&iter);
        }
        return;
    }
    guint count=0;
    for (guint i=0;i<G_N_ELEMENTS (panels);i++) {
        GtkTreeIter iter;
        if (panels[i].category!=category || !hub_lookup (self,100+i,&iter)) continue;
        add_panel_line (self,hcard (parent),100+i,TRUE);
        count++;
    }
    if (!count)
        append_h (parent,hlabel (TXT ("当前没有可用的设备","No devices available"),"hub-sub"));
}
static void hub_sidebar (CcWindow *self)
{
    WinHome *h=&self->hub;
    if (!h->ready || h->disposing) return;
    gboolean searching=gtk_search_bar_get_search_mode (self->search_bar);
    gtk_widget_set_visible (h->proxy,!searching);
    gboolean results=searching && *gtk_editable_get_text (GTK_EDITABLE (self->search_entry));
    gtk_stack_set_visible_child_name (h->side,results?"search":"groups");
    int page=h->route.page;
    int index=page>=100?panels[page-100].category:(page>=11?4:page);
    gtk_list_box_select_row (h->list,GTK_LIST_BOX_ROW (h->rows[index]));
    gtk_widget_set_sensitive (h->back,searching || h->route.count>0);
}
// Only ordinary Adwaita panels. A panel with custom title controls owns them.
static AdwHeaderBar *hub_heading (GtkWidget *w, GtkWidget *content)
{
    if (w==content || !gtk_widget_get_visible (w)) return NULL;
    if (ADW_IS_HEADER_BAR (w)) return ADW_HEADER_BAR (w);
    for (GtkWidget *k=gtk_widget_get_first_child (w); k; k=gtk_widget_get_next_sibling (k)) {
        AdwHeaderBar *result=hub_heading (k,content);
        if (result) return result;
    }
    return NULL;
}
static void hub_crumb (CcWindow *self)
{
    WinHome *h=&self->hub;
    if (!h->ready || h->disposing || !self->current_panel || h->route.page<100) return;
    AdwNavigationPage *page=adw_navigation_view_get_visible_page (self->navigation);
    gboolean about=page && g_strcmp0(adw_navigation_page_get_tag(page),"about")==0;
    if (!page || (GTK_WIDGET (page)!=self->current_panel && !about)) return;
    GtkWidget *bar=adw_navigation_page_get_child (page);
    if (!ADW_IS_TOOLBAR_VIEW (bar) || gtk_widget_has_css_class (bar,"hub-detail")) return;
    AdwToolbarView *toolbar=ADW_TOOLBAR_VIEW (bar);
    AdwHeaderBar *head=hub_heading (bar,adw_toolbar_view_get_content (toolbar));
    if (!head || adw_header_bar_get_title_widget (head) || !adw_header_bar_get_show_title (head)) return;
    if (gtk_widget_has_css_class (bar,"pt-toolbar")) {
        adw_navigation_page_set_title (page,TXT ("鼠标","Mouse"));
        g_object_bind_property (self->split_view,"collapsed",head,"show-back-button",G_BINDING_SYNC_CREATE);
    }
    if (about) {
        adw_navigation_page_set_title (page,TXT ("系统信息","About"));
        g_object_bind_property (self->split_view,"collapsed",head,"show-back-button",G_BINDING_SYNC_CREATE);
        style_h (bar,"pc-toolbar");
    }
    int index=panels[h->route.page-100].category;
    GtkWidget *line=style_h (hbox (8),"hub-crumb");
    const char *title=adw_navigation_page_get_title (page);
    if (index!=8 && index!=9 && g_strcmp0 (title,hub_title (index))!=0) {
        GtkWidget *item=hub_button (self,index,hlabel (hub_title (index),NULL),"hub-up");
        gtk_widget_set_tooltip_text (item,hub_title (index));
        append_h (line,item);
        append_h (line,hsymbol ("go-next-symbolic",18));
    }
    GtkWidget *name=append_h (line,grow_h (hlabel (title,NULL)));
    if (index==8 || index==9) gtk_label_set_text (GTK_LABEL (name),hub_title (index));
    else g_object_bind_property (page,"title",name,"label",G_BINDING_SYNC_CREATE);
    adw_header_bar_set_show_title (head,FALSE);
    style_h (GTK_WIDGET (head),"hub-top");
    style_h (bar,"hub-detail");
    adw_toolbar_view_add_top_bar (toolbar,line);
    adw_toolbar_view_set_top_bar_style (toolbar,ADW_TOOLBAR_FLAT);
}
#include "depth.inc"
#include "personal.inc"
static void home_external (CcWindow *self,const char *id)
{
    WinHome *h=&self->hub;
    if (!h->ready || h->disposing || h->moving) return;
    int page=hub_number (id);
    AdwNavigationPage *shown=adw_navigation_view_get_visible_page (self->navigation);
    if (shown && g_strcmp0 (id,"system")==0 && g_strcmp0 (adw_navigation_page_get_tag(shown),"about")==0)
        page=hub_number ("about");
    if (page<0) return;
    hub_push (&h->route,page);
    hub_transition (self,page,FALSE,FALSE);
    hub_crumb (self);
    gtk_stack_set_visible_child_name (h->body,"detail");
    gtk_search_bar_set_search_mode (self->search_bar,FALSE);
    hub_sidebar (self);
    adw_navigation_split_view_set_show_content (self->split_view,TRUE);
}
static void home_navigate (CcWindow *self,int page,gboolean history)
{
    WinHome *h=&self->hub;
    if (!h->ready || h->disposing || h->moving || page<0) return;
    GtkTreeIter iter;
    if (page>=11 && page<100 && (!h->preferences || page>13)) return;
    if (page==8) page=hub_number ("universal-access");
    if (page==9) page=hub_number ("privacy");
    if (page>=100 && !hub_lookup (self,page,&iter)) page=0;
    h->moving=TRUE;
    // Re-entering a selected row should still reveal the right pane on a
    // narrow screen. Never rebuild its contents or reset a scrolled viewport.
    AdwNavigationPage *visible=adw_navigation_view_get_visible_page (self->navigation);
    if (history && h->route.page==page &&
        (page<100 || (self->current_panel &&
          (GTK_WIDGET (visible)==self->current_panel ||
           (visible && page==hub_number("about") && g_strcmp0(adw_navigation_page_get_tag(visible),"about")==0))))) {
        gtk_search_bar_set_search_mode (self->search_bar,FALSE);
        hub_sidebar (self);
        adw_navigation_split_view_set_show_content (self->split_view,TRUE);
        h->moving=FALSE;
        return;
    }
    gboolean parent=history && page<100 && h->route.count && h->route.before[h->route.count-1]==page;
    hub_transition (self,page,(!history || (parent && !h->sidebar)),h->sidebar);
    if (parent) hub_back (&h->route);
    else if (history) hub_push (&h->route,page);
    else h->route.page=page;
    gtk_search_bar_set_search_mode (self->search_bar,FALSE);
    hub_sidebar (self);
    if (page>=100) {
        const char *id=panels[page-100].id;
        CcPanelCategory kind;
        gtk_tree_model_get (GTK_TREE_MODEL (self->store),&iter,COL_CATEGORY,&kind,-1);
        gtk_stack_set_visible_child_name (h->body,"detail");
        show_panel_cb (self,id,kind==CC_CATEGORY_SYSTEM?"system":(kind==CC_CATEGORY_PRIVACY?"privacy":NULL));
        hub_crumb (self);
    } else {
        if (page>=11) personal_show (self,page);
        else gtk_stack_set_visible_child_name (h->body,"dash");
        if (self->current_panel) {
            cc_panel_deactivate (CC_PANEL (self->current_panel));
            cc_window_set_active_panel (self,NULL);
            self->current_panel=NULL;
            self->old_panel=NULL;
            g_clear_pointer (&self->current_panel_id,g_free);
            adw_navigation_view_replace (self->navigation,NULL,0);
        }
        if (page>=11) goto finish;
        // The previous list is still in the other stack child. Reuse a
        // scrolled list on Back. Home must refresh its recent settings.
        GtkScrolledWindow *deck=GTK_SCROLLED_WINDOW (h->deck);
        GtkAdjustment *scroll=gtk_scrolled_window_get_vadjustment (deck);
        gboolean resume=page>0 && h->deck_page==page && (!history || parent) &&
                        gtk_adjustment_get_value (scroll)>0;
        if (!resume) {
            h->deck_page=page;
            h->columns=h->hero=h->net=NULL;
            GtkWidget *body=style_h (vbox (page==0?22:5),"hub-in");
            gtk_widget_set_valign (body,GTK_ALIGN_START);
            gtk_label_set_text (GTK_LABEL (h->heading),hub_title (page));
            if (!page) hub_home (self,body);
            else hub_category (self,body,page);
            gtk_scrolled_window_set_child (deck,body);
            gtk_adjustment_set_value (gtk_scrolled_window_get_vadjustment (deck),0);
        }
    }
finish:
    adw_navigation_split_view_set_show_content (self->split_view,TRUE);
    h->moving=FALSE;
}
static void home_back (CcWindow *self)
{
    WinHome *h=&self->hub;
    if (gtk_search_bar_get_search_mode (self->search_bar)) {
        gtk_search_bar_set_search_mode (self->search_bar,FALSE);return;
    }
    if (h->route.page>=100 && self->current_panel) {
        AdwNavigationPage *page=adw_navigation_view_get_visible_page (self->navigation);
        AdwNavigationPage *previous=page?adw_navigation_view_get_previous_page (self->navigation,page):NULL;
        gboolean subroute=g_strcmp0 (self->current_panel_id,panels[h->route.page-100].id)!=0;
        if (previous && !(subroute && GTK_WIDGET (previous)==self->current_panel) && adw_navigation_view_pop (self->navigation)) return;
    }
    if (h->route.count>0) home_navigate (self,hub_back (&h->route),FALSE);
}
static void hub_select (GtkListBox *list,GtkListBoxRow *row,CcWindow *self)
{
    int index=gtk_list_box_row_get_index (row);
    if (index>=0 && index<(int)G_N_ELEMENTS (pages)) {
        self->hub.sidebar=TRUE;
        home_navigate (self,index,TRUE);
        self->hub.sidebar=FALSE;
    }
}
static void hub_search (CcWindow *self)
{
    gtk_search_bar_set_search_mode (self->search_bar,TRUE);
    gtk_widget_grab_focus (GTK_WIDGET (self->search_entry));
}
static void home_destroy (CcWindow *self)
{
    self->hub.disposing=TRUE;
    g_clear_object (&self->hub.wall);
    g_clear_object (&self->hub.preferences);
    g_clear_object (&self->hub.appearance);
}
static GtkStack *hub_stack (void)
{
    GtkStack *stack=GTK_STACK (gtk_stack_new ());
    gtk_stack_set_hhomogeneous (stack,FALSE);
    gtk_stack_set_vhomogeneous (stack,FALSE);
    gtk_stack_set_transition_type (stack,GTK_STACK_TRANSITION_TYPE_NONE);
    return stack;
}
static GtkWidget *hub_scroll (void)
{
    GtkWidget *v=gtk_scrolled_window_new ();
    gtk_scrolled_window_set_policy (GTK_SCROLLED_WINDOW (v),GTK_POLICY_NEVER,GTK_POLICY_AUTOMATIC);
    gtk_widget_set_vexpand (v,TRUE);
    return v;
}
static void home_attach (CcWindow *self)
{
    WinHome *h=&self->hub;
    if (h->ready || h->disposing) return;
    AdwStyleManager *mgr=adw_style_manager_get_for_display (gtk_widget_get_display (GTK_WIDGET (self)));
    if (!g_object_get_data (G_OBJECT (mgr),"settings-home-css")) {
        g_autoptr(GtkCssProvider) provider=gtk_css_provider_new ();
        gtk_css_provider_load_from_string (provider,
#include "hub-style.inc"
        );
        gtk_style_context_add_provider_for_display (gtk_widget_get_display (GTK_WIDGET (self)),
            GTK_STYLE_PROVIDER (provider),GTK_STYLE_PROVIDER_PRIORITY_USER+2);
        g_object_set_data (G_OBJECT (mgr),"settings-home-css",GINT_TO_POINTER (1));
    }
    h->preferences=personal_settings ();
    if (h->preferences) {
        cc_personal_search (self->panel_list,11,"winbar-taskbar",TXT ("任务栏","Taskbar"),TXT ("对齐方式、托盘和任务栏行为","Alignment, tray and behaviors"),"view-more-horizontal-symbolic");
        cc_personal_search (self->panel_list,12,"winbar-start",TXT ("开始菜单","Start"),TXT ("固定项、推荐和布局","Pins, recommendations and layout"),"view-grid-symbolic");
        cc_personal_search (self->panel_list,13,"winbar-folders",TXT ("开始菜单文件夹","Start folders"),TXT ("电源按钮旁的快捷方式","Shortcuts next to Power"),"folder-symbolic");
    }
    h->appearance=g_settings_new ("org.gnome.desktop.interface");
    style_h (GTK_WIDGET (self),"win-settings");
    hub_colors (self);
    g_signal_connect_object (mgr,"notify::dark",G_CALLBACK (hub_colors),self,G_CONNECT_SWAPPED);
    g_signal_connect_object (mgr,"notify::high-contrast",G_CALLBACK (hub_colors),self,G_CONNECT_SWAPPED);
    AdwNavigationPage *left=adw_navigation_split_view_get_sidebar (self->split_view);
    AdwToolbarView *bar=ADW_TOOLBAR_VIEW (adw_navigation_page_get_child (left));
    GtkWidget *search=GTK_WIDGET (gtk_widget_get_template_child (GTK_WIDGET (self),CC_TYPE_WINDOW,"search_button"));
    AdwHeaderBar *heading=ADW_HEADER_BAR (gtk_widget_get_ancestor (search,ADW_TYPE_HEADER_BAR));
    gtk_widget_set_visible (search,FALSE);
    gtk_widget_add_css_class (GTK_WIDGET (bar),"hub-side");
    style_h (GTK_WIDGET (heading),"hub-top");
    adw_navigation_split_view_set_sidebar_width_unit (self->split_view,ADW_LENGTH_UNIT_PX);
    adw_navigation_split_view_set_min_sidebar_width (self->split_view,264);
    adw_navigation_split_view_set_max_sidebar_width (self->split_view,308);
    adw_navigation_split_view_set_sidebar_width_fraction (self->split_view,0.355);
    adw_header_bar_set_title_widget (heading,hbox (0));
    h->back=style_h (gtk_button_new_from_icon_name ("go-previous-symbolic"),"flat");
    gtk_widget_set_tooltip_text (h->back,TXT ("返回 (Alt+←)","Back (Alt+Left)"));
    adw_header_bar_pack_start (heading,h->back);
    g_signal_connect_object (h->back,"clicked",G_CALLBACK (home_back),self,G_CONNECT_SWAPPED);
    adw_header_bar_pack_start (heading,hlabel (_("Settings"),"hub-app-title"));
    g_object_ref (self->search_bar);
    adw_toolbar_view_remove (bar,GTK_WIDGET (self->search_bar));
    GtkWidget *acct=hbox (14);
    GtkWidget *avatar=GTK_WIDGET (adw_avatar_new (52,g_get_user_name (),TRUE));
    append_h (acct,avatar);
    GtkWidget *user=append_h (acct,grow_h (vbox (4)));
    gtk_widget_set_valign (user,GTK_ALIGN_CENTER);
    append_h (user,hlabel (g_get_user_name (),"hub-bold"));
    append_h (user,hlabel (TXT ("本地账户","Local account"),"hub-sub"));
    h->account=hub_button (self,6,acct,"hub-account");
    adw_toolbar_view_add_top_bar (bar,h->account);
    GtkWidget *field=hbox (12);
    append_h (field,grow_h (hlabel (TXT ("查找设置","Find a setting"),"hub-hint")));
    append_h (field,hsymbol ("edit-find-symbolic",14));
    h->proxy=style_h (gtk_button_new (),"hub-proxy");
    gtk_button_set_child (GTK_BUTTON (h->proxy),field);
    gtk_widget_set_cursor_from_name (h->proxy,"text");
    g_signal_connect_object (h->proxy,"clicked",G_CALLBACK (hub_search),self,G_CONNECT_SWAPPED);
    adw_toolbar_view_add_top_bar (bar,h->proxy);
    gtk_search_entry_set_placeholder_text (self->search_entry,TXT ("查找设置","Find a setting"));
    adw_toolbar_view_add_top_bar (bar,GTK_WIDGET (self->search_bar));
    g_object_unref (self->search_bar);
    GtkWidget *native_scroll=g_object_ref (adw_toolbar_view_get_content (bar));
    adw_toolbar_view_set_content (bar,NULL);
    h->side=hub_stack ();
    gtk_stack_add_named (h->side,native_scroll,"search");
    g_object_unref (native_scroll);
    GtkWidget *groups=hub_scroll ();
    gtk_stack_add_named (h->side,groups,"groups");
    GtkWidget *rail=cc_panel_list_new ();
    h->list=cc_build_home_list (CC_PANEL_LIST (rail));
    style_h (GTK_WIDGET (h->list),"hub-groups");
    for (guint i=0;i<G_N_ELEMENTS (pages);i++) {
        GtkWidget *row=h->rows[i]=gtk_list_box_row_new ();
        GtkWidget *line=hbox (14);
        append_h (line,hub_icon (i,20));
        append_h (line,grow_h (hlabel (hub_title (i),NULL)));
        gtk_list_box_row_set_child (GTK_LIST_BOX_ROW (row),line);
        gtk_accessible_update_property (GTK_ACCESSIBLE (row),GTK_ACCESSIBLE_PROPERTY_LABEL,hub_title (i),-1);
        gtk_list_box_append (h->list,row);
    }
    g_signal_connect_object (h->list,"row-activated",G_CALLBACK (hub_select),self,0);
    gtk_scrolled_window_set_child (GTK_SCROLLED_WINDOW (groups),rail);
    adw_toolbar_view_set_content (bar,GTK_WIDGET (h->side));
    adw_toolbar_view_set_top_bar_style (bar,ADW_TOOLBAR_FLAT);
    AdwNavigationPage *content=adw_navigation_split_view_get_content (self->split_view);
    g_object_ref (self->navigation);
    adw_navigation_page_set_child (content,NULL);
    h->body=hub_stack ();
    gtk_stack_add_named (h->body,GTK_WIDGET (self->navigation),"detail");
    g_object_unref (self->navigation);
    AdwToolbarView *dash=ADW_TOOLBAR_VIEW (style_h (adw_toolbar_view_new (),"hub-dash"));
    GtkWidget *righthead=style_h (adw_header_bar_new (),"hub-top");
    adw_header_bar_set_title_widget (ADW_HEADER_BAR (righthead),hbox (0));
    adw_toolbar_view_add_top_bar (dash,righthead);
    h->heading=hlabel ("","hub-heading");
    gtk_accessible_update_property (GTK_ACCESSIBLE (h->heading),GTK_ACCESSIBLE_PROPERTY_LEVEL,1,-1);
    adw_toolbar_view_add_top_bar (dash,h->heading);
    h->deck=hub_scroll ();
    adw_toolbar_view_set_content (dash,h->deck);
    adw_toolbar_view_set_top_bar_style (dash,ADW_TOOLBAR_FLAT);
    gtk_stack_add_named (h->body,GTK_WIDGET (dash),"dash");
    h->scene=g_object_new (win_scene_get_type (),NULL);
    adw_bin_set_child (ADW_BIN (h->scene),GTK_WIDGET (h->body));
    adw_navigation_page_set_child (content,h->scene);
    h->ready=TRUE;
    g_signal_connect_object (self->search_entry,"notify::text",G_CALLBACK (hub_sidebar),self,G_CONNECT_SWAPPED);
    g_signal_connect_object (self->search_bar,"notify::search-mode-enabled",G_CALLBACK (hub_sidebar),self,G_CONNECT_SWAPPED);
    g_signal_connect_object (self,"notify::default-width",G_CALLBACK (hub_size),self,G_CONNECT_SWAPPED);
    g_signal_connect_object (self->split_view,"notify::collapsed",G_CALLBACK (hub_size),self,G_CONNECT_SWAPPED);
    if (h->pending && h->preferences) {
        int target=h->pending;
        h->pending=0;
        h->route.page=4;
        home_navigate (self,target,TRUE);
    } else if (self->current_panel_id) home_external (self,self->current_panel_id);
    else if (gtk_search_bar_get_search_mode (self->search_bar)) {
        g_autofree char *initial=g_strdup (gtk_editable_get_text (GTK_EDITABLE (self->search_entry)));
        home_navigate (self,0,FALSE);
        cc_window_set_search_item (self,initial);
    } else home_navigate (self,0,FALSE);
}
#undef TXT
