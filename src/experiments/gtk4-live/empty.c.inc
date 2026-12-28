static gboolean gpm_stats_highlight_device (const gchar *path);
static void
win4_devices_changed (void)
{
    GtkWidget *book = GTK_WIDGET (gtk_builder_get_object (builder, "notebook1"));
    GtkWidget *tree = GTK_WIDGET (gtk_builder_get_object (builder, "scrolledwindow2"));
    GtkWidget *container = GTK_WIDGET (gtk_builder_get_object (builder, "box1"));
    GtkWidget *empty = g_object_get_data (G_OBJECT(container), "empty");
    if (devices->len == 0 && !empty) {
        gboolean zh = g_str_has_prefix (g_get_language_names ()[0], "zh_CN");
        empty = gtk_box_new (GTK_ORIENTATION_VERTICAL, 14);
        gtk_widget_set_hexpand (empty, TRUE);
        gtk_widget_set_valign (empty, GTK_ALIGN_CENTER);
        GtkWidget *image = gtk_image_new_from_icon_name ("battery-missing-symbolic");
        gtk_image_set_pixel_size (GTK_IMAGE (image), 48);
        gtk_widget_add_css_class (image, "dim-label");
        gtk_box_append (GTK_BOX (empty), image);
        GtkWidget *hint = gtk_label_new (zh ? "暂无可显示电源统计的设备" : "No devices with power statistics");
        gtk_box_append (GTK_BOX (empty), hint);
        gtk_box_append (GTK_BOX (container), empty);
        g_object_set_data (G_OBJECT(container), "empty", empty);
    }
    if (empty)
        gtk_widget_set_visible (empty, devices->len == 0);
    gtk_widget_set_visible (tree, devices->len > 0);
    gtk_widget_set_visible (book, devices->len > 0);
    if (devices->len && !current_device)
        gpm_stats_highlight_device (up_device_get_object_path (g_ptr_array_index (devices, 0)));
}
