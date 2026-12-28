// SPDX-License-Identifier: GPL-3.0-or-later
#include "motion.h"
#include "prefs.moc"
namespace {
bool root(const QWidget *w) {
    return w && w->window()->inherits("fcitx::kcm::MainWindow");
}
bool selector(const QWidget *w) {
    return w && w->objectName() == "qt_tabwidget_tabbar" && w->parentWidget() &&
           w->parentWidget()->objectName() == "pageWidget" && root(w);
}
void panel(QPainter *p, QRectF r, const QColor &fill, const QColor &stroke, int radius = 5) {
    p->setRenderHint(QPainter::Antialiasing);
    p->setBrush(fill);
    p->setPen(stroke.alpha() ? QPen(stroke, 1) : QPen(Qt::NoPen));
    p->drawRoundedRect(r.adjusted(.5, .5, -.5, -.5), radius, radius);
}
void focusBox(QPainter *p, QRect r) {
    panel(p, r.adjusted(1, 1, -1, -1), Qt::transparent, QColor("#18202c"), 4);
}
void chevron(QPainter *p, QPointF c, int degree = 0) {
    p->save();
    p->translate(c);
    p->rotate(degree);
    p->drawPolyline(QPolygonF{{-4, -2}, {0, 2}, {4, -2}});
    p->restore();
}
const QColor text("#18202a"), border("#d9dfe6"), accent("#0067c0"), muted("#878d94"), canvas("#f2f5f9");

class InputStyle final : public QProxyStyle {
    Preferences prefs;
    QPalette initial;
    bool initialized = false, native = false;
    static void paletteForList(QWidget *w, bool reset) {
        if (!qobject_cast<QAbstractItemView *>(w))
            return;
        if (reset) {
            w->setPalette(QPalette());
            return;
        }
        QPalette p = w->palette();
        colors(p);
        p.setColor(QPalette::AlternateBase, QColor("#f5f7fa"));
        w->setPalette(p);
    }
    static QIcon shortcut() {
        // The installed Win11 theme uses a graphite A key for Fcitx.
        // Qt's SVG loader is optional, so draw the same key at native sizes.
        QIcon icon;
        for (int sz : {16, 24, 32, 48, 64, 96}) {
            QPixmap pic(sz, sz);
            pic.fill(Qt::transparent);
            QPainter p(&pic);
            p.scale(sz / 16., sz / 16.);
            p.setRenderHint(QPainter::Antialiasing);
            QLinearGradient fill(1, 1, 15, 15);
            fill.setColorAt(0, QColor("#5e6162"));
            fill.setColorAt(1, QColor("#393939"));
            p.setPen(Qt::NoPen);
            p.setBrush(fill);
            p.drawRoundedRect(QRectF(1, 1, 14, 14), 1.6, 1.6);
            p.setPen(QPen(Qt::white, 1.5, Qt::SolidLine, Qt::SquareCap, Qt::RoundJoin));
            p.drawPolyline(QPolygonF{{5, 11.5}, {7.7, 4.5}, {8.3, 4.5}, {11, 11.5}});
            p.drawLine(QPointF(6, 9.5), QPointF(10, 9.5));
            p.end();
            icon.addPixmap(pic);
        }
        return icon;
    }
    static void colors(QPalette &p) {
        p.setColor(QPalette::Window, canvas);
        p.setColor(QPalette::Base, Qt::white);
        p.setColor(QPalette::Button, Qt::white);
        p.setColor(QPalette::AlternateBase, QColor("#f6f8fb"));
        p.setColor(QPalette::Highlight, QColor("#cce4fd"));
        p.setColor(QPalette::HighlightedText, text);
        p.setColor(QPalette::Accent, accent);
        p.setColor(QPalette::PlaceholderText, QColor("#707987"));
        for (auto role : {QPalette::WindowText, QPalette::ButtonText, QPalette::Text}) {
            p.setColor(role, text);
            p.setColor(QPalette::Disabled, role, muted);
        }
    }
    bool styled(const QWidget *w) const {
        return !prefs.native && root(w);
    }
    static void field(QPainter *p, const QStyleOption *opt, bool editor) {
        bool active = opt->state & State_HasFocus;
        QRect r = opt->rect;
        QColor fill = opt->state & State_Enabled ? Qt::white : QColor("#f8f9fb");
        if (!editor && (opt->state & State_MouseOver))
            fill = QColor("#f4f7fa");
        panel(p, r, fill, border);
        p->setPen(
            QPen(active ? accent : QColor("#a4acb5"), active ? 2. : 1., Qt::SolidLine, Qt::RoundCap));
        p->drawLine(QPointF(r.left() + 4, r.bottom() + .2), QPointF(r.right() - 4, r.bottom() + .2));
    }
    static bool namedAction(QPainter *p, const QString &id, QRect r, bool enabled) {
        static const QHash<QString, int> directions = {
            {"addIMButton", 90}, {"removeIMButton", -90}, {"moveUpButton", 180}, {"moveDownButton", 0}};
        p->setRenderHint(QPainter::Antialiasing);
        p->setBrush(Qt::NoBrush);
        p->setPen(
            QPen(enabled ? text : QColor("#a9afb7"), 1.4, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
        p->translate(r.x() + r.width() * .5, r.y() + r.height() * .5);
        if (directions.contains(id)) {
            int d = directions[id];
            if (p->layoutDirection() == Qt::RightToLeft && std::abs(d) == 90)
                d = -d;
            chevron(p, {0, 0}, d);
        } else if (id == "addGroupButton") {
            p->drawLine(-5, 0, 5, 0);
            p->drawLine(0, -5, 0, 5);
        } else if (id == "deleteGroupButton") {
            p->drawLine(-6, -4, 6, -4);
            p->drawLine(-2, -6, 2, -6);
            p->drawPolyline(QPolygonF{{-4.5, -3}, {-4, 6}, {4, 6}, {4.5, -3}});
            for (int x : {-1, 1})
                p->drawLine(x, -1, x, 3);
        } else if (id == "configureButton") {
            for (int i = 0; i < 3; ++i) {
                const int y = i * 5 - 5, x = i == 1 ? -2 : 2;
                p->drawLine(-6, y, 6, y);
                p->save();
                p->setBrush(Qt::white);
                p->drawEllipse(QPointF(x, y), 1.65, 1.65);
                p->restore();
            }
        } else if (id == "layoutButton") {
            p->drawRoundedRect(QRectF(-7, -5, 14, 10), 1.4, 1.4);
            for (int x : {-4, 0, 4})
                for (int y : {-2, 0})
                    p->drawPoint(x, y);
            p->drawLine(-3, 3, 3, 3);
        } else
            return false;
        return true;
    }

  public:
    InputStyle() : QProxyStyle("Fusion") {
        native = prefs.native;
        connect(&prefs, &Preferences::updated, this, [this] {
            if (native == prefs.native)
                return;
            native = prefs.native;
            QPalette pal = initial;
            if (!prefs.native)
                colors(pal);
            QApplication::setPalette(pal);
            for (QWidget *w : QApplication::allWidgets())
                if (root(w)) {
                    paletteForList(w, native);
                    w->updateGeometry();
                    w->update();
                }
        });
    }
    void polish(QApplication *app) override {
        QProxyStyle::polish(app);
        auto f = app->font();
        const double factor = prefs.textScale(f);
        if (f.pointSizeF() > 0 && factor > 0 && !qFuzzyCompare(factor, 1.)) {
            f.setPointSizeF(f.pointSizeF() * factor);
            app->setFont(f);
        }
    }
    void polish(QPalette &pal) override {
        QProxyStyle::polish(pal);
        if (!initialized) {
            initial = pal;
            initialized = true;
        }
        if (!prefs.native)
            colors(pal);
    }
    bool eventFilter(QObject *obj, QEvent *e) override {
        if (e->type() == QEvent::ParentChange) {
            if (auto *w = qobject_cast<QToolButton *>(obj); w && w->parentWidget() &&
                w->property("_inputAwaitingRow").toBool()) {
                w->removeEventFilter(this);
                w->setAttribute(Qt::WA_DontShowOnScreen, false);
                w->setProperty("_inputAwaitingRow", QVariant());
            }
        }
        return QProxyStyle::eventFilter(obj, e);
    }
    void polish(QWidget *w) override {
        QProxyStyle::polish(w);
        // In fcitx5-configtool 5.1.18 the remove-key tool buttons are
        // briefly shown as top-level windows before entering their row.
        // Only the real configuration window should request activation.
        if (w->isWindow() && !w->parentWidget() && qobject_cast<QToolButton *>(w) &&
            !w->testAttribute(Qt::WA_DontShowOnScreen)) {
            w->setAttribute(Qt::WA_DontShowOnScreen);
            w->setProperty("_inputAwaitingRow", true);
            w->installEventFilter(this);
        }
        if (!root(w))
            return;
        if (!prefs.native)
            paletteForList(w, false);
        if (w->isWindow())
            w->setWindowIcon(shortcut());
        if (auto *tab = qobject_cast<QTabBar *>(w); tab && selector(tab)) {
            tab->setAttribute(Qt::WA_Hover);
            if (!w->findChild<QObject *>("inputHoverMotion", Qt::FindDirectChildrenOnly))
                for (int i = 0; i < tab->count(); ++i)
                    new Hover(w, &prefs, i);
            auto *s = tab->parentWidget()->findChild<QStackedWidget *>("qt_tabwidget_stackedwidget");
            if (s && !w->findChild<QObject *>("inputSelection", Qt::FindDirectChildrenOnly))
                new Selection(tab, s, &prefs);
        }
        if (qobject_cast<QAbstractButton *>(w) && !qobject_cast<QCheckBox *>(w) &&
            !w->findChild<QObject *>("inputHoverMotion", Qt::FindDirectChildrenOnly))
            new Hover(w, &prefs);
    }
    void unpolish(QWidget *w) override {
        for (auto name : {"inputSelection", "inputHoverMotion"})
            qDeleteAll(w->findChildren<QObject *>(name, Qt::FindDirectChildrenOnly));
        QProxyStyle::unpolish(w);
    }
    QRect subElementRect(SubElement se, const QStyleOption *o, const QWidget *w) const override {
        auto r = QProxyStyle::subElementRect(se, o, w);
        if (styled(w)) {
            if (se == SE_TabWidgetTabContents && w->objectName() == "pageWidget" && r.width() > 120 &&
                r.height() > 100)
                r.adjust(10, 9, -10, -9);
            if (se == SE_ComboBoxFocusRect)
                r.adjust(3, 2, -3, -2);
        }
        return r;
    }
    int pixelMetric(PixelMetric m, const QStyleOption *o, const QWidget *w) const override {
        if (styled(w)) {
            switch (m) {
            case PM_TabBarTabOverlap:
            case PM_TabBarBaseOverlap:
            case PM_TabBarTabShiftHorizontal:
            case PM_TabBarTabShiftVertical:
                return 0;
            case PM_TabBarTabHSpace:
                return 36;
            case PM_TabBarTabVSpace:
                return 24;
            case PM_ButtonShiftHorizontal:
            case PM_ButtonShiftVertical:
                return 0;
            case PM_ScrollBarExtent:
                return 12;
            case PM_IndicatorHeight:
            case PM_IndicatorWidth:
                return 19;
            case PM_CheckBoxLabelSpacing:
                return 8;
            case PM_DefaultFrameWidth:
                if (qobject_cast<const QTabWidget *>(w))
                    return 8;
                if (qobject_cast<const QLineEdit *>(w))
                    return 5;
                if (qobject_cast<const QAbstractItemView *>(w))
                    return 3;
                break;
            case PM_LayoutTopMargin:
                return w->objectName() == "centralwidget" ? 1 : 10;
            case PM_LayoutLeftMargin:
            case PM_LayoutRightMargin:
            case PM_LayoutBottomMargin:
                return w->objectName() == "centralwidget" ? 16 : 10;
            case PM_LayoutHorizontalSpacing:
            case PM_LayoutVerticalSpacing:
                return 8;
            default:
                break;
            }
        }
        return QProxyStyle::pixelMetric(m, o, w);
    }
    QSize sizeFromContents(ContentsType type, const QStyleOption *o, const QSize &s,
                           const QWidget *w) const override {
        QSize v = QProxyStyle::sizeFromContents(type, o, s, w);
        if (styled(w)) {
            if (type == CT_TabBarTab && selector(w))
                return v.expandedTo({88, 44});
            if (type == CT_ItemViewItem)
                return v.expandedTo({0, 29});
            if (type == CT_PushButton)
                return v.expandedTo({0, 32});
            if (type == CT_ToolButton)
                return v.expandedTo({32, 32});
            if (type == CT_LineEdit || type == CT_ComboBox)
                return v.expandedTo({0, 32});
        }
        return v;
    }
    int styleHint(StyleHint h, const QStyleOption *o, const QWidget *w,
                  QStyleHintReturn *ret) const override {
        if (styled(w) && h == SH_DialogButtonBox_ButtonsHaveIcons)
            return 0;
        return QProxyStyle::styleHint(h, o, w, ret);
    }
    void drawPrimitive(PrimitiveElement e, const QStyleOption *o, QPainter *p,
                       const QWidget *w) const override {
        if (!styled(w))
            return QProxyStyle::drawPrimitive(e, o, p, w);
        const auto s = o->state;
        const bool enabled = s & State_Enabled, down = s & State_Sunken, checked = s & State_On;
        const auto r = o->rect;
        p->save();
        switch (e) {
        case PE_FrameGroupBox:
            panel(p, r, Qt::white, border, 7);
            break;
        case PE_FrameTabWidget:
            panel(p, r, Qt::white, border, 8);
            break;
        case PE_FrameTabBarBase:
            break;
        case PE_Frame:
            if (qobject_cast<const QAbstractItemView *>(w)) {
                panel(p, r, Qt::transparent, (s & State_HasFocus) ? accent : border, 6);
                break;
            }
            p->restore();
            return QProxyStyle::drawPrimitive(e, o, p, w);
        case PE_IndicatorArrowUp:
        case PE_IndicatorArrowDown:
        case PE_IndicatorArrowLeft:
        case PE_IndicatorArrowRight:
            if (qobject_cast<const QScrollBar *>(w)) {
                p->setRenderHint(QPainter::Antialiasing);
                p->setPen(QPen(QColor("#8995a0"), 1.4, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
                chevron(p, r.center(),
                        e == PE_IndicatorArrowUp
                            ? 180
                            : (e == PE_IndicatorArrowDown ? 0 : (e == PE_IndicatorArrowLeft ? 90 : -90)));
                break;
            }
            p->restore();
            return QProxyStyle::drawPrimitive(e, o, p, w);
        case PE_PanelButtonCommand:
        case PE_PanelButtonTool: {
            const double amount = w->property("inputHover").toDouble();
            const int t = int(amount * 10);
            const QColor fill =
                enabled ? (down ? QColor("#e5eaf0")
                                : (checked ? QColor("#e5f1fe") : QColor(255 - t, 255 - t, 255 - t / 2)))
                        : QColor("#f7f8fa");
            panel(p, r, fill, enabled ? border : QColor("#e7eaf0"));
            break;
        }
        case PE_PanelLineEdit:
        case PE_FrameLineEdit:
            field(p, o, true);
            break;
        case PE_IndicatorCheckBox: {
            const bool on = checked || (s & State_NoChange);
            const QColor blue = enabled ? (down ? QColor("#135a9f") : accent) : muted;
            panel(p, r, on ? blue : Qt::white, on ? blue : QColor("#818995"), 4);
            if (on) {
                p->translate(r.center());
                p->setPen(QPen(Qt::white, 1.7, Qt::SolidLine, Qt::RoundCap, Qt::RoundJoin));
                if (checked)
                    p->drawPolyline(QPolygonF{{-4, 0}, {-1, 3}, {5, -3}});
                else
                    p->drawLine(-4, 0, 4, 0);
            }
            break;
        }
        default:
            p->restore();
            return QProxyStyle::drawPrimitive(e, o, p, w);
        }
        p->restore();
    }
    void drawControl(ControlElement e, const QStyleOption *o, QPainter *p,
                     const QWidget *w) const override {
        if (!styled(w))
            return QProxyStyle::drawControl(e, o, p, w);
        if (e == CE_TabBarTab && selector(w)) {
            auto *t = qstyleoption_cast<const QStyleOptionTab *>(o);
            if (!t)
                return;
            p->save();
            const auto r = t->rect;
            const bool selected = t->state & State_Selected;
            const int i = static_cast<const QTabBar *>(w)->tabAt(r.center());
            auto bg = QColor("#dfe6ee");
            bg.setAlphaF(w->property(("inputTabHover" + QByteArray::number(i)).constData()).toDouble() *
                         .70);
            panel(p, r.adjusted(2, 5, -2, -9), bg, Qt::transparent);
            auto f = p->font();
            if (selected)
                f.setWeight(QFont::DemiBold);
            p->setFont(f);
            p->setPen(t->state & State_Enabled ? (selected ? text : QColor("#374555")) : muted);
            int flags = Qt::AlignCenter | Qt::TextShowMnemonic;
            if (!styleHint(SH_UnderlineShortcut, o, w, nullptr))
                flags |= Qt::TextHideMnemonic;
            p->drawText(r.adjusted(1, 0, -1, -4), flags, t->text);
            if ((t->state & State_HasFocus) && (t->state & State_KeyboardFocusChange))
                focusBox(p, r.adjusted(1, 2, -1, -1));
            p->restore();
            return;
        }
        if (e == CE_PushButtonLabel) {
            auto *btn = qstyleoption_cast<const QStyleOptionButton *>(o);
            if (btn && !btn->text.isEmpty()) {
                auto copy = *btn;
                if (qobject_cast<const QDialogButtonBox *>(w->parentWidget()))
                    copy.icon = QIcon();
                p->save();
                auto f = p->font();
                f.setWeight(QFont::Normal);
                p->setFont(f);
                QProxyStyle::drawControl(e, &copy, p, w);
                p->restore();
                return;
            }
        }
        if (e == CE_ToolButtonLabel) {
            p->save();
            auto action = w->objectName();
            if (action.isEmpty() && w->parentWidget()) {
                auto *parent = w->parentWidget();
                if (parent->inherits("fcitx::kcm::KeyListWidget"))
                    action = "addGroupButton";
                else if (parent->parentWidget() &&
                         parent->parentWidget()->inherits("fcitx::kcm::KeyListWidget"))
                    action = "deleteGroupButton";
            }
            const bool handled = namedAction(p, action, o->rect, o->state & State_Enabled);
            p->restore();
            if (handled)
                return;
        }
        return QProxyStyle::drawControl(e, o, p, w);
    }
    void drawComplexControl(ComplexControl c, const QStyleOptionComplex *o, QPainter *p,
                            const QWidget *w) const override {
        if (styled(w) && c == CC_GroupBox) {
            auto *group = qstyleoption_cast<const QStyleOptionGroupBox *>(o);
            if (group && !(o->subControls & SC_GroupBoxCheckBox)) {
                auto frame = subControlRect(c, o, SC_GroupBoxFrame, w);
                const auto label = subControlRect(c, o, SC_GroupBoxLabel, w);
                frame.setTop(std::min(label.bottom() + 6, frame.bottom()));
                p->save();
                panel(p, frame, Qt::white, border, 7);
                p->setPen(text);
                auto f = p->font();
                f.setWeight(QFont::DemiBold);
                p->setFont(f);
                p->drawText(label.adjusted(0, -4, 0, 0),
                            Qt::AlignLeading | Qt::AlignVCenter | Qt::TextShowMnemonic, group->text);
                p->restore();
                return;
            }
        }
        if (styled(w) && c == CC_ScrollBar) {
            p->save();
            const bool vertical = !(o->state & State_Horizontal);
            const bool hover = o->state & State_MouseOver;
            const int margin = hover ? 2 : 4;
            p->fillRect(o->rect, Qt::white);
            const auto &thumb = subControlRect(c, o, SC_ScrollBarSlider, w);
            if (o->state & State_Enabled) {
                const QRect box = vertical ? thumb.adjusted(margin, 0, -margin, 0)
                                           : thumb.adjusted(0, margin, 0, -margin);
                panel(p, box, hover ? QColor("#828d98") : QColor("#b8bec6"), Qt::transparent, 4);
            }
            if (hover) {
                auto arrow = [&](SubControl button, PrimitiveElement icon) {
                    auto copy = *o;
                    copy.rect = subControlRect(c, o, button, w);
                    drawPrimitive(icon, &copy, p, w);
                };
                arrow(SC_ScrollBarSubLine, vertical ? PE_IndicatorArrowUp : PE_IndicatorArrowLeft);
                arrow(SC_ScrollBarAddLine, vertical ? PE_IndicatorArrowDown : PE_IndicatorArrowRight);
            }
            p->restore();
            return;
        }
        if (styled(w) && c == CC_ComboBox && qobject_cast<const QComboBox *>(w) &&
            !static_cast<const QComboBox *>(w)->isEditable()) {
            p->save();
            field(p, o, false);
            p->setPen(QPen(o->state & State_Enabled ? text : muted, 1.3, Qt::SolidLine, Qt::RoundCap,
                           Qt::RoundJoin));
            chevron(p, subControlRect(c, o, SC_ComboBoxArrow, w).center());
            p->restore();
            return;
        }
        return QProxyStyle::drawComplexControl(c, o, p, w);
    }
};
} // namespace
class Plugin final : public QStylePlugin {
    Q_OBJECT
    Q_PLUGIN_METADATA(IID QStyleFactoryInterface_iid FILE "style.json")
  public:
    QStyle *create(const QString &k) override {
        return k.compare("FluentSettings", Qt::CaseInsensitive) ? nullptr : new InputStyle();
    }
};
#include "style.moc"
