// SPDX-License-Identifier: GPL-2.0-or-later
// CcAboutPage remains the owner of all original rows and actions.
// The standard GNOME view opens on demand inside the current Settings window.
typedef struct {
    guint64 ram, usable, speed;
    int chinese;
    const char *host, *os, *build, *firmware;
} WinMachine;
extern void win_pc_page (GtkScrolledWindow *, GtkButton *, GtkButton *, GtkWidget *, GtkWidget *, const WinMachine *);
#define PC_TEXT(c,e) (g_str_has_prefix (g_get_language_names ()[0],"zh") ? (c) : (e))
static guint64
configured_ram_speed (void)
{
    const char *subsystems[] = { "dmi",NULL };
    g_autoptr(GUdevClient) client = g_udev_client_new (subsystems);
    g_autoptr(GUdevDevice) dmi = g_udev_client_query_by_sysfs_path (client,"/sys/devices/virtual/dmi/id");
    if (!dmi) return 0;
    guint64 slots = g_udev_device_get_property_as_uint64 (dmi,"MEMORY_ARRAY_NUM_DEVICES");
    guint64 rate=0;
    for (guint i=0;i<MIN (slots,256);i++) {
        g_autofree char *key=g_strdup_printf ("MEMORY_DEVICE_%u_CONFIGURED_SPEED_MTS",i);
        guint64 actual=g_udev_device_get_property_as_uint64 (dmi,key);
        if (actual>0 && (rate==0 || actual<rate)) rate=actual;
    }
    return rate;
}
// Edit only through GNOME's own CcHostnameEntry and its native Apply
// action. Never mirror unsaved text onto the summary or the clipboard.
static void
pc_update_name (gpointer user_data)
{
    g_autoptr(GtkLabel) mirror=GTK_LABEL(user_data);
    g_autofree char *name=cc_hostname_get_display_hostname (cc_hostname_get_default ());
    if (name && *name) gtk_label_set_label (mirror,name);
}
static void
pc_applied (CcAboutPage *self)
{
    GtkLabel *mirror=g_object_get_data (G_OBJECT (self),"pc-name");
    g_timeout_add_seconds_once (3,pc_update_name,g_object_ref (mirror));
}
static void
pc_return_entry (AdwDialog *dialog,CcAboutPage *self)
{
    AdwPreferencesGroup *to=g_object_get_data (G_OBJECT (dialog),"pc-parent");
    GtkWidget *entry=GTK_WIDGET(self->hostname_row);
    AdwPreferencesGroup *from=ADW_PREFERENCES_GROUP (gtk_widget_get_ancestor(entry,ADW_TYPE_PREFERENCES_GROUP));
    if (!to || !from || from==to) return;
    g_object_ref (entry);
    adw_preferences_group_remove (from,entry);
    adw_preferences_group_add (to,entry);
    g_object_unref (entry);
}
static void
pc_rename (GtkButton *button,CcAboutPage *self)
{
    GtkWidget *entry=GTK_WIDGET (self->hostname_row);
    gboolean permitted=gtk_widget_get_sensitive(entry);
    AdwDialog *dialog=adw_dialog_new ();
    adw_dialog_set_title (dialog,gtk_button_get_label (button));
    adw_dialog_set_content_width (dialog,450);
    GtkWidget *view=adw_toolbar_view_new ();
    adw_toolbar_view_add_top_bar (ADW_TOOLBAR_VIEW (view),adw_header_bar_new ());
    GtkWidget *group=adw_preferences_group_new ();
    gtk_widget_set_margin_start (group,20);
    gtk_widget_set_margin_end (group,20);
    gtk_widget_set_margin_bottom (group,22);
    GtkLabel *mirror=g_object_get_data (G_OBJECT (self),"pc-name");
    g_autofree char *title=g_strdup_printf (PC_TEXT ("当前名称　%s","Current name  %s"),gtk_label_get_text(mirror));
    adw_preferences_group_set_title (ADW_PREFERENCES_GROUP(group),title);
    if (!permitted)
        adw_preferences_group_set_description (ADW_PREFERENCES_GROUP(group),PC_TEXT ("当前会话没有更改名称的权限。","Your session does not allow renaming this device."));
    GtkWidget *previous=gtk_widget_get_ancestor (entry,ADW_TYPE_PREFERENCES_GROUP);
    if (!previous) return;
    g_object_set_data_full (G_OBJECT (dialog),"pc-parent",g_object_ref(previous),g_object_unref);
    g_object_ref (entry);
    adw_preferences_group_remove (ADW_PREFERENCES_GROUP(previous),entry);
    adw_preferences_group_add (ADW_PREFERENCES_GROUP(group),entry);
    g_object_unref (entry);
    adw_toolbar_view_set_content (ADW_TOOLBAR_VIEW(view),group);
    adw_dialog_set_child (dialog,view);
    g_signal_connect_object (dialog,"closed",G_CALLBACK (pc_return_entry),self,0);
    adw_dialog_present (dialog,GTK_WIDGET (self));
    if (permitted) gtk_widget_grab_focus (entry);
}
static void
pc_original (GtkButton *button, CcAboutPage *self)
{
    AdwDialog *dialog=g_object_get_data (G_OBJECT (self),"pc-native");
    if (!g_object_get_data (G_OBJECT (dialog),"pc-loaded")) {
        cc_about_page_setup_overview (self);
        cc_about_page_setup_virt (self);
        g_object_set_data (G_OBJECT (dialog),"pc-loaded",GINT_TO_POINTER (1));
    }
    adw_dialog_present (dialog,GTK_WIDGET (self));
}
static void
pc_setup (CcAboutPage *self)
{
    GtkWidget *native=adw_toast_overlay_get_child (self->toast_overlay);
    g_object_ref (native);
    GtkWidget *scroll=gtk_scrolled_window_new ();
    adw_toast_overlay_set_child (self->toast_overlay,scroll);
    AdwDialog *dialog=adw_dialog_new ();
    g_object_set_data_full (G_OBJECT (self),"pc-native",g_object_ref_sink (dialog),g_object_unref);
    adw_dialog_set_title (dialog,PC_TEXT ("系统详细信息","System details"));
    adw_dialog_set_content_width (dialog,640);
    adw_dialog_set_content_height (dialog,594);
    GtkWidget *bar=adw_toolbar_view_new ();
    adw_toolbar_view_add_top_bar (ADW_TOOLBAR_VIEW (bar),adw_header_bar_new ());
    self->native_overlay=ADW_TOAST_OVERLAY (adw_toast_overlay_new ());
    adw_toast_overlay_set_child (self->native_overlay,native);
    adw_toolbar_view_set_content (ADW_TOOLBAR_VIEW (bar),GTK_WIDGET (self->native_overlay));
    g_object_unref (native);
    adw_dialog_set_child (dialog,bar);
    GtkWidget *more=gtk_button_new_with_label (PC_TEXT ("更多系统信息","More system information"));
    GtkWidget *rename=gtk_button_new_with_label (PC_TEXT ("重命名这台电脑","Rename this PC"));
    g_signal_connect_object (rename,"clicked",G_CALLBACK (pc_rename),self,0);
    g_signal_connect_object (self->hostname_row,"apply",G_CALLBACK (pc_applied),self,G_CONNECT_SWAPPED);
    g_signal_connect_object (more,"clicked",G_CALLBACK (pc_original),self,0);
    const char *name=gtk_editable_get_text (GTK_EDITABLE (self->hostname_row));
    g_autofree char *os=g_get_os_info (G_OS_INFO_KEY_PRETTY_NAME);
    g_autofree char *build=get_os_image_version ();
    g_autofree char *bios=get_firmware_version_string ();
    WinMachine data={get_ram_size_dmi (),get_ram_size_libgtop (),configured_ram_speed (),
                     PC_TEXT (1,0),name&&*name?name:g_get_host_name (),os,build,bios};
    GtkWidget *mirror=gtk_label_new (data.host);
    g_object_set_data_full (G_OBJECT (self),"pc-name",g_object_ref_sink(mirror),g_object_unref);
    get_gnome_version_string (self);
    win_pc_page (GTK_SCROLLED_WINDOW (scroll),GTK_BUTTON (rename), GTK_BUTTON (more),
                 GTK_WIDGET (self->gnome_version_row),mirror,&data);
}
