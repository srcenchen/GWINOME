// SPDX-License-Identifier: GPL-2.0-or-later
typedef struct { double top; double bottom; } WinNavSpan;
typedef struct {
    WinNavSpan start;
    double center;
    gint64 time;
    int index;
    guint tick;
    gboolean valid;
    gboolean active;
} WinNavState;
