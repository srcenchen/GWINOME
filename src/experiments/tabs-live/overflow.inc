// SPDX-License-Identifier: GPL-3.0-or-later
// Use the view's live page model so a close or reorder cannot select a stale index.
static GtkWidget *
win_tabs_list_item (gpointer item, gpointer data)
{
  GtkWidget *row = gtk_list_box_row_new ();
  GtkWidget *box = gtk_box_new (GTK_ORIENTATION_HORIZONTAL, 9);
  GtkWidget *mark = gtk_image_new_from_icon_name ("object-select-symbolic");
  GtkWidget *text = gtk_label_new (NULL);
  GtkWidget *spacer = gtk_box_new (GTK_ORIENTATION_HORIZONTAL, 0);
  gtk_widget_set_size_request (spacer, 16, -1);
  gtk_box_append (GTK_BOX (spacer), mark);
  gtk_label_set_ellipsize (GTK_LABEL (text), PANGO_ELLIPSIZE_MIDDLE);
  gtk_label_set_xalign (GTK_LABEL (text), 0);
  gtk_widget_set_hexpand (text, TRUE);
  gtk_box_append (GTK_BOX (box), spacer);
  gtk_box_append (GTK_BOX (box), text);
  gtk_list_box_row_set_child (GTK_LIST_BOX_ROW (row), box);
  g_object_bind_property (item, "selected", mark, "visible", G_BINDING_SYNC_CREATE);
  g_object_bind_property (item, "title", text, "label", G_BINDING_SYNC_CREATE);
  g_object_bind_property (item, "title", row, "tooltip-text", G_BINDING_SYNC_CREATE);
  return row;
}
static void
win_tabs_list_activate (GtkListBox *list, GtkListBoxRow *row, AdwTabView *view)
{
  int index = gtk_list_box_row_get_index (row);
  GtkWidget *popover = gtk_widget_get_ancestor (GTK_WIDGET (list), GTK_TYPE_POPOVER);
  if (!popover || index < 0 || index >= adw_tab_view_get_n_pages (view)) return;
  adw_tab_view_set_selected_page (view, adw_tab_view_get_nth_page (view, index));
  gtk_popover_popdown (GTK_POPOVER (popover));
  gtk_widget_grab_focus (GTK_WIDGET (view));
}
static void
win_tabs_list_overflow (AdwTabBar *bar, GParamSpec *pspec, GtkStack *holder)
{
  gtk_stack_set_visible_child_name (holder, adw_tab_bar_get_is_overflowing (bar) ? "menu" : "drag");
}
static void
win_tabs_list (AdwTabView *view, AdwTabBar *bar)
{
  GtkBox *box = GTK_BOX (gtk_widget_get_parent (GTK_WIDGET (gtk_widget_get_parent (GTK_WIDGET (bar)))));
  GtkWidget *handle = gtk_widget_get_last_child (GTK_WIDGET (box));
  GtkWidget *holder = gtk_stack_new ();
  GtkWidget *menu = gtk_menu_button_new ();
  GtkWidget *popover = gtk_popover_new ();
  GtkWidget *scroll = gtk_scrolled_window_new ();
  GtkWidget *list = gtk_list_box_new ();
  const char *title = g_dgettext ("libadwaita", "View Open Tabs");
  g_autoptr (GtkSelectionModel) pages = adw_tab_view_get_pages (view);
  gtk_menu_button_set_icon_name (GTK_MENU_BUTTON (menu), "pan-down-symbolic");
  gtk_menu_button_set_has_frame (GTK_MENU_BUTTON (menu), FALSE);
  gtk_menu_button_set_popover (GTK_MENU_BUTTON (menu), popover);
  gtk_widget_set_valign (menu, GTK_ALIGN_CENTER);
  gtk_widget_add_css_class (menu, "win-tab-list");
  gtk_widget_set_tooltip_text (menu, title);
  gtk_accessible_update_property (GTK_ACCESSIBLE (menu), GTK_ACCESSIBLE_PROPERTY_LABEL, title, -1);
  gtk_popover_set_has_arrow (GTK_POPOVER (popover), FALSE);
  gtk_popover_set_child (GTK_POPOVER (popover), scroll);
  gtk_scrolled_window_set_policy (GTK_SCROLLED_WINDOW (scroll), GTK_POLICY_NEVER, GTK_POLICY_AUTOMATIC);
  gtk_scrolled_window_set_propagate_natural_height (GTK_SCROLLED_WINDOW (scroll), TRUE);
  gtk_scrolled_window_set_max_content_height (GTK_SCROLLED_WINDOW (scroll), 285);
  gtk_scrolled_window_set_child (GTK_SCROLLED_WINDOW (scroll), list);
  gtk_widget_add_css_class (list, "win-open-tabs");
  gtk_list_box_set_selection_mode (GTK_LIST_BOX (list), GTK_SELECTION_NONE);
  gtk_list_box_bind_model (GTK_LIST_BOX (list), G_LIST_MODEL (pages), win_tabs_list_item, NULL, NULL);
  g_signal_connect_object (list, "row-activated", G_CALLBACK (win_tabs_list_activate), view, 0);
  g_object_ref (handle);
  gtk_box_remove (box, handle);
  gtk_stack_add_named (GTK_STACK (holder), handle, "drag");
  g_object_unref (handle);
  gtk_stack_add_named (GTK_STACK (holder), menu, "menu");
  gtk_box_append (box, holder);
  g_signal_connect_object (bar, "notify::is-overflowing", G_CALLBACK (win_tabs_list_overflow), holder, 0);
  win_tabs_list_overflow (bar, NULL, GTK_STACK (holder));
}
