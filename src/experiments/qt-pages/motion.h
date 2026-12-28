// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <QtWidgets>
#include <QAccessibilityHints>
#include <gio/gio.h>
#include <cmath>
struct Span {
    double left, right;
};
extern "C" Span win_input_line(Span, double, qint64);
extern "C" double win_tab_opacity(qint64, double);
extern "C" double win_input_hover(int, double, bool);

class Preferences final : public QObject {
    Q_OBJECT
    GSettings *a11y = nullptr, *ui = nullptr;
    static GSettings *open(const char *name) {
        auto *src = g_settings_schema_source_get_default();
        auto *schema = src ? g_settings_schema_source_lookup(src, name, true) : nullptr;
        if (!schema)
            return nullptr;
        auto *settings = g_settings_new_full(schema, nullptr, nullptr);
        g_settings_schema_unref(schema);
        return settings;
    }
    static void changed(GSettings *, const char *, gpointer context) {
        auto *pref = static_cast<Preferences *>(context);
        QTimer::singleShot(0, pref, [pref] { pref->read(); });
    }
    void read() {
        const auto *h = QGuiApplication::styleHints()->accessibility();
        const bool contrast = (a11y && g_settings_get_boolean(a11y, "high-contrast")) ||
                              h->contrastPreference() == Qt::ContrastPreference::HighContrast;
        const bool dark = ui && g_settings_get_enum(ui, "color-scheme") == 1;
        const bool reduce = (ui && !g_settings_get_boolean(ui, "enable-animations")) ||
                            (a11y && g_settings_get_enum(a11y, "reduced-motion") == 1) ||
                            h->motionPreference() == Qt::MotionPreference::ReducedMotion;
        if (native == (contrast || dark) && quiet == reduce)
            return;
        native = contrast || dark;
        quiet = reduce;
        Q_EMIT updated();
    }

  public:
    bool native = false, quiet = false;
    double textScale(const QFont &font) const {
        const int dpi = qEnvironmentVariableIntValue("WININPUT_FONT_DPI");
        if (dpi > 0)
            return dpi / 96.;
        // With the GTK platform theme, use GNOME text scaling only if Qt
        // received the original point size. Avoid double scaling.
        if (!ui || qgetenv("QT_QPA_PLATFORMTHEME") != "gtk3")
            return 1.;
        auto *name = g_settings_get_string(ui, "font-name");
        const double base = QString::fromUtf8(name).section(' ', -1).toDouble();
        g_free(name);
        return base > 0 && std::abs(font.pointSizeF() - base) < .51
                   ? g_settings_get_double(ui, "text-scaling-factor")
                   : 1.;
    }
    Preferences() {
        ui = open("org.gnome.desktop.interface");
        a11y = open("org.gnome.desktop.a11y.interface");
        for (auto *s : {ui, a11y})
            if (s)
                g_signal_connect(s, "changed", G_CALLBACK(changed), this);
        auto *h = QGuiApplication::styleHints()->accessibility();
        connect(h, &QAccessibilityHints::motionPreferenceChanged, this, &Preferences::read);
        connect(h, &QAccessibilityHints::contrastPreferenceChanged, this, &Preferences::read);
        read();
    }
    ~Preferences() override {
        for (auto *s : {ui, a11y})
            if (s) {
                g_signal_handlers_disconnect_by_data(s, this);
                g_object_unref(s);
            }
    }
  Q_SIGNALS:
    void updated();
};

// These layers are mouse transparent. Navigation and the actual content
// always belong to Fcitx. Nothing reads or saves the text behind the veil.
class Layer final : public QWidget {
  public:
    bool marker;
    Span bar{};
    double opacity = 0;
    explicit Layer(QWidget *parent, bool underline) : QWidget(parent), marker(underline) {
        setAttribute(Qt::WA_TransparentForMouseEvents);
        setAttribute(Qt::WA_NoSystemBackground);
        setFocusPolicy(Qt::NoFocus);
        hide();
    }
    void paintEvent(QPaintEvent *) override {
        QPainter p(this);
        if (marker) {
            p.setRenderHint(QPainter::Antialiasing);
            p.setPen(Qt::NoPen);
            p.setBrush(QColor("#0067c0"));
            p.drawRoundedRect(QRectF(bar.left, height() - 5, bar.right - bar.left, 3), 1.5, 1.5);
        } else
            p.fillRect(rect(), QColor::fromRgbF(1, 1, 1, opacity));
    }
};

class Selection final : public QObject {
    QTabBar *tabs;
    QPointer<QStackedWidget> stack;
    QPointer<Layer> marker, veil;
    Preferences *prefs;
    QTimeLine clock{185};
    int index = -1;
    double target = 0;
    Span start{};
    double center() const {
        const auto r = tabs->tabRect(tabs->currentIndex());
        return std::round(r.x() + r.width() / 2.);
    }
    void frame(int ms) {
        if (!marker || !stack || !veil)
            return;
        if (ms >= 185) {
            veil->hide();
        } else {
            veil->opacity = 1. - win_tab_opacity(ms * 1000LL, .74);
            veil->update();
        }
    }
    void sync() {
        clock.stop();
        if (!marker || !stack || !veil)
            return;
        veil->hide();
        index = tabs->currentIndex();
        if (prefs->native || !tabs->isVisible() || index < 0) {
            marker->hide();
            return;
        }
        target = center();
        marker->setGeometry(tabs->rect());
        marker->bar = {target - 9, target + 9};
        marker->raise();
        marker->show();
        marker->update();
    }
    void select(int i) {
        if (i == index)
            return;
        if (prefs->native || prefs->quiet || !tabs->isVisible() || !marker || !veil || !stack || i < 0 ||
            !marker->isVisible() || index < 0 || tabs->tabRect(i).isEmpty()) {
            sync();
            return;
        }
        clock.stop();
        index = i;
        target = center();
        marker->bar = {target - 9, target + 9};
        marker->update();
        veil->setGeometry(stack->rect());
        veil->raise();
        frame(0);
        veil->show();
        clock.start();
    }
    bool eventFilter(QObject *obj, QEvent *e) override {
        switch (e->type()) {
        case QEvent::Resize:
        case QEvent::Show:
        case QEvent::Hide:
        case QEvent::LayoutDirectionChange:
        case QEvent::FontChange:
            if (obj == tabs || e->type() == QEvent::Resize)
                sync();
            break;
        default:
            break;
        }
        return false;
    }

  public:
    Selection(QTabBar *t, QStackedWidget *s, Preferences *p)
        : QObject(t), tabs(t), stack(s), marker(new Layer(t, true)), veil(new Layer(s, false)), prefs(p) {
        setObjectName("inputSelection");
        clock.setFrameRange(0, 185);
        clock.setEasingCurve(QEasingCurve::Linear);
        clock.setUpdateInterval(8);
        connect(&clock, &QTimeLine::frameChanged, this, &Selection::frame);
        connect(&clock, &QTimeLine::finished, this, &Selection::sync);
        connect(tabs, &QTabBar::currentChanged, this, &Selection::select);
        connect(prefs, &Preferences::updated, this, &Selection::sync);
        tabs->installEventFilter(this);
        stack->installEventFilter(this);
        sync();
    }
    ~Selection() override {
        delete veil;
        delete marker;
    }
};

class Hover final : public QObject {
    QWidget *target;
    Preferences *prefs;
    QTimeLine timer{167};
    double start = 0;
    bool over = false;
    int tabIndex;
    QByteArray property;
    void settle() {
        timer.stop();
        target->setProperty(property.constData(), over ? 1. : 0.);
        target->update();
    }
    bool eventFilter(QObject *, QEvent *e) override {
        bool next = false;
        if (e->type() == QEvent::Hide || e->type() == QEvent::Leave || e->type() == QEvent::HoverLeave)
            next = false;
        else if (tabIndex < 0 && e->type() == QEvent::Enter)
            next = true;
        else if (tabIndex >= 0 && (e->type() == QEvent::HoverMove || e->type() == QEvent::HoverEnter)) {
            auto pos = static_cast<QHoverEvent *>(e)->position().toPoint();
            next = static_cast<QTabBar *>(target)->tabAt(pos) == tabIndex;
        } else
            return false;
        if (next == over)
            return false;
        over = next;
        if (prefs->native || prefs->quiet || !target->isVisible() || !target->isEnabled()) {
            settle();
            return false;
        }
        timer.stop();
        start = target->property(property.constData()).toDouble();
        timer.start();
        return false;
    }

  public:
    Hover(QWidget *w, Preferences *p, int index = -1)
        : QObject(w), target(w), prefs(p), tabIndex(index),
          property(index < 0 ? QByteArray("inputHover")
                             : QByteArray("inputTabHover") + QByteArray::number(index)) {
        setObjectName("inputHoverMotion");
        timer.setFrameRange(0, 167);
        timer.setUpdateInterval(12);
        timer.setEasingCurve(QEasingCurve::Linear);
        connect(&timer, &QTimeLine::frameChanged, this, [this](int t) {
            target->setProperty(property.constData(), win_input_hover(t, start, over));
            target->update();
        });
        connect(&timer, &QTimeLine::finished, this, &Hover::settle);
        connect(prefs, &Preferences::updated, this, &Hover::settle);
        w->installEventFilter(this);
    }
};
