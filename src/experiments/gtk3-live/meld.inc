// SPDX-License-Identifier: GPL-2.0-or-later
// Meld 3.24's FileDiff._compare_files_internal asks a text view to
// grab focus even if its background comparison is not the active page.
// GTK then tries to dispatch keys to a view that has no GdkWindow.
// Leave the existing focus in place. Never forward input or choose a
// replacement control. This does not run for ordinary notebook widgets.
static void
meld_view_request (GtkWidget *view, gpointer unused)
{
    if (gtk_widget_get_realized (view)) return;
    GtkWidget *w = gtk_widget_get_ancestor (view, GTK_TYPE_NOTEBOOK);
    if (!w || g_strcmp0 (G_OBJECT_TYPE_NAME (w), "MeldNotebook") != 0) return;
    GtkNotebook *b = GTK_NOTEBOOK (w);
    int i = gtk_notebook_get_current_page (b);
    if (i < 0) return;
    GtkWidget *active = gtk_notebook_get_nth_page (b, i);
    if (!active || gtk_widget_is_ancestor (view, active)) return;
    if (trace) g_printerr ("BOOK ignore inactive Meld view\n");
    g_signal_stop_emission_by_name (view, "grab-focus");
}
static void
meld_views (GtkWidget *w, gpointer unused)
{
    if (g_strcmp0 (G_OBJECT_TYPE_NAME (w), "MeldSourceView") == 0) {
        if (!g_object_get_data (G_OBJECT (w), "winbook-meld-guard")) {
            g_signal_connect (w, "grab-focus", G_CALLBACK (meld_view_request), NULL);
            g_object_set_data (G_OBJECT (w), "winbook-meld-guard", GINT_TO_POINTER (1));
        }
    } else if (GTK_IS_CONTAINER (w)) {
        gtk_container_foreach (GTK_CONTAINER (w), meld_views, NULL);
    }
}
static gboolean
meld_added (GSignalInvocationHint *hint, guint count, const GValue *values, gpointer unused)
{
    if (count < 2 || g_strcmp0 (g_get_prgname (), "org.gnome.Meld") != 0) return TRUE;
    GtkWidget *w = g_value_get_object (values);
    GtkWidget *page = g_value_get_object (values + 1);
    if (w && page && g_strcmp0 (G_OBJECT_TYPE_NAME (w), "MeldNotebook") == 0 &&
        g_strcmp0 (G_OBJECT_TYPE_NAME (page), "FileDiff") == 0)
        meld_views (page, NULL);
    return TRUE;
}
