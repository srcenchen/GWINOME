// SPDX-License-Identifier: GPL-2.0-or-later
typedef struct {
    int page, count, before[32], recent[3];
} HubRoutes;
extern bool hub_push (HubRoutes *, int);
extern int hub_back (HubRoutes *);
extern bool hub_two_columns (int, double);
typedef struct {
    HubRoutes route;
    int deck_page, pending;
    GSettings *preferences;
    GtkStack *side, *body;
    GtkWidget *scene,*back, *proxy, *account, *deck, *columns, *hero, *net, *heading;
    GtkListBox *list;
    GtkWidget *rows[11];
    gboolean ready, moving, disposing, sidebar;
    GtkWidget *wall;
    GSettings *appearance;
} WinHome;
static void home_attach (CcWindow *self);
static void home_external (CcWindow *self, const char *id);
static void home_back (CcWindow *self);
static void home_destroy (CcWindow *self);
GtkListBox *cc_build_home_list (CcPanelList *list);
void cc_personal_search (CcPanelList *list,int page,const char *id,const char *name,const char *description,const char *icon);
