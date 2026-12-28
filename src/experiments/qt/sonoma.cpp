#include <QtWaylandClient/private/qwaylandabstractdecoration_p.h>
#include <QtWaylandClient/private/qwaylanddecorationplugin_p.h>
#include <QtWaylandClient/private/qwaylandwindow_p.h>
#include <QPainter>
#include <qpa/qwindowsysteminterface.h>
#include <QtWaylandClient/private/qwaylandinputdevice_p.h>
#include <QPainterPath>
#include <QPalette>
#include <QIcon>
#include <QWindow>
#include <QGuiApplication>
#include <QPointer>
#include <QElapsedTimer>
#include <QStyleHints>
#include <QTimer>
#include <QVariantAnimation>
#include <array>

using namespace QtWaylandClient;
class CaptionButtons final : public QWaylandAbstractDecoration {
    static constexpr int header = 32;
    int hover=-1, pressed=-1;
    QElapsedTimer click;
    bool watchingState=false;
    QPointF previous;
    bool primaryWindow() const {
        return window()->type()==Qt::Window && !window()->transientParent();
    }

    QTimer hoverWatch;
    QVariantAnimation easing;
    std::array<qreal,3> light{},from{},to{};
    void animateHover() {
        easing.stop();
        from=light;
        for(int i=0;i<3;++i)to[i]=hover==i&&enabled(i)?1.0:0.0;
        easing.setDuration(hover<0?92:112);
        easing.start();
    }
    QPointer<QWaylandInputDevice> pointerDevice;
    bool inContent(QPointF p) const {
        return QRectF(edge(),header,window()->width(),window()->height()).contains(p)
            && p.x()<edge()+window()->width() && p.y()<header+window()->height();
    }
    void refreshCaption() {
        update();
        if(window()->isExposed())
            QWindowSystemInterface::handleExposeEvent(window(),QRect(0,0,1,1));
    }
    bool maximized() const {return window()->windowStates() & Qt::WindowMaximized;}
    // Keep the buffer origin stable through a Wayland configure. Qt prepares
    // the backing store before the QWindow state-change event reaches widgets.
    // Changing these margins at that point leaves undamaged tiles transparent.
    // Integral physical pixels at 125%, 150% and 175% keep Qt backing stores aligned.
    static constexpr int edge() {return 4;}
    bool enabled(int index) const {
        auto flags = window()->flags();
        if (index == 0) return !flags.testFlag(Qt::CustomizeWindowHint) || flags.testFlag(Qt::WindowCloseButtonHint);
        const bool standard=primaryWindow() && !flags.testFlag(Qt::CustomizeWindowHint);
        if (index == 1) return standard || flags.testFlag(Qt::WindowMinimizeButtonHint);
        return (standard || flags.testFlag(Qt::WindowMaximizeButtonHint)) &&
            window()->minimumSize()!=window()->maximumSize();
    }
    static constexpr int buttonWidth=46;
    int slotX(int i) const {
        const int d=i==0?1:i==2?2:3;
        return edge()+window()->width()-d*buttonWidth;
    }
    int hit(QPointF p) const {
        if (p.y()<0 || p.y()>=header || border(p)) return -1;
        for (int i=0;i<3;++i)
            if(p.x()>=slotX(i) && p.x()<slotX(i)+buttonWidth && enabled(i)) return i;
        return -1;
    }
    void perform(int n) {
        if (n<0 || !enabled(n)) return;
        QWindow *w=window();
        QTimer::singleShot(0,w,[w,n]{
            if(n==0) w->close();
            else if(n==1) w->showMinimized();
            else if(w->windowStates() & Qt::WindowMaximized) w->showNormal();
            else w->showMaximized();
        });
    }
    Qt::Edges border(QPointF p) const {
        Qt::Edges sides;
        if (maximized()) return sides;
        if (window()->maximumWidth()!=window()->minimumWidth()) {
            if (p.x()<edge()) sides|=Qt::LeftEdge;
            if (p.x()>=window()->width()+edge()) sides|=Qt::RightEdge;
        }
        if (window()->maximumHeight()!=window()->minimumHeight()) {
            if (p.y()<edge()) sides|=Qt::TopEdge;
            if (p.y()>=window()->height()+header) sides|=Qt::BottomEdge;
        }
        return sides;
    }
    void begin(QWaylandInputDevice *dev,QPointF p,Qt::Edges sides) {
        if(sides) {startResize(dev,sides,Qt::LeftButton);click.invalidate();return;}
        if (hit(p)>=0 || p.y()>=header) {click.invalidate();return;}
        auto hints = QGuiApplication::styleHints();
        if (click.isValid() && click.elapsed() < hints->mouseDoubleClickInterval() &&
            (p-previous).manhattanLength()<hints->startDragDistance()) {
            click.invalidate();
            perform(2);
        } else {
            previous=p;
            click.start();
            startMove(dev,Qt::LeftButton);
        }
    }
public:
#if QT_VERSION < QT_VERSION_CHECK(6,0,0)
    QMargins margins() const override {
        return QMargins(edge(),header,edge(),edge());
    }
    using TouchState=Qt::TouchPointState;
    static constexpr auto touchDown=Qt::TouchPointPressed, touchUp=Qt::TouchPointReleased;
#else
    QMargins margins(MarginsType type=Full) const override {
        const int s=edge();
        if(type==ShadowsOnly) return QMargins(s,0,s,s);
        if(type==ShadowsExcluded) return QMargins(0,header,0,0);
        return QMargins(s,header,s,s);
    }
    using TouchState=QEventPoint::State;
    static constexpr auto touchDown=TouchState::Pressed, touchUp=TouchState::Released;
#endif
    bool handleMouse(QWaylandInputDevice *dev,const QPointF &p,const QPointF &,
        Qt::MouseButtons buttons,Qt::KeyboardModifiers) override {
        const int before=hover, wasPressed=pressed;
        if(inContent(p) && pressed<0) {
            if(hover>=0){hover=-1;animateHover();}
            hoverWatch.stop();
            setMouseButtons(Qt::NoButton);
            return false;
        }
        const auto sides=border(p);
        hover=hit(p);
        Qt::CursorShape shape=Qt::ArrowCursor;
        if(sides & (Qt::TopEdge|Qt::BottomEdge)) {
            if(sides & (Qt::LeftEdge|Qt::RightEdge))
                shape=bool(sides&Qt::TopEdge)==bool(sides&Qt::LeftEdge)?Qt::SizeFDiagCursor:Qt::SizeBDiagCursor;
            else shape=Qt::SizeVerCursor;
        } else if(sides) shape=Qt::SizeHorCursor;
#if QT_VERSION < QT_VERSION_CHECK(6,0,0)
        waylandWindow()->setMouseCursor(dev,QCursor(shape));
#else
        waylandWindow()->applyCursor(dev,QCursor(shape));
#endif
        if(isRightClicked(buttons)) showWindowMenu(dev);
        if(isLeftClicked(buttons)) {
            pressed=hover;
            begin(dev,p,sides);
        } else if(isLeftReleased(buttons)) {
            if(pressed==hover) perform(pressed);
            pressed=-1;
        }
        setMouseButtons(buttons);
        if(hover>=0){
            pointerDevice=dev;
            if(!hoverWatch.isActive())hoverWatch.start(80);
        }else hoverWatch.stop();
        if(before!=hover)animateHover();
        if(pressed!=wasPressed)refreshCaption();
        return true;
    }
    bool handleTouch(QWaylandInputDevice *dev,const QPointF &p,const QPointF &,
        TouchState state,Qt::KeyboardModifiers) override {
        if(inContent(p) && pressed<0)return false;
        if(state==touchDown) {
            pressed=hit(p);
            begin(dev,p,border(p));
        } else if (state==touchUp) {
            if(pressed==hit(p)) perform(pressed);
            pressed=-1;
        }
        return true;
    }
protected:
    void paint(QPaintDevice *canvas) override {
        if (!watchingState) {
            watchingState=true;
            easing.setStartValue(0.0);
            easing.setEndValue(1.0);
            easing.setEasingCurve(QEasingCurve::OutCubic);
            connect(&easing,&QVariantAnimation::valueChanged,this,[this](const QVariant &v){
                for(int i=0;i<3;++i) light[i]=from[i]+(to[i]-from[i])*v.toReal();
                refreshCaption();
            });
            connect(&hoverWatch,&QTimer::timeout,this,[this]{
                if(pointerDevice && pointerDevice->pointerFocus()==waylandWindow())return;
                hoverWatch.stop();
                hover=pressed=-1;
                setMouseButtons(Qt::NoButton);
                animateHover();
            });
            connect(window(), &QWindow::activeChanged, this, [this]{refreshCaption();}, Qt::QueuedConnection);
            connect(window(), &QWindow::windowStateChanged, this, [this]{
                hover=pressed=-1;
                easing.stop();light.fill(0);
                update();
            }, Qt::QueuedConnection);
        }
        QPainter g(canvas);
        g.setRenderHint(QPainter::Antialiasing);
        const bool dark=QGuiApplication::palette().color(QPalette::Window).lightness()<138;
        const bool active=window()->isActive();
        const QColor bg(dark ? "#2c2c2c" : (active?"#edf2f9":"#f3f5f9"));
#if QT_VERSION < QT_VERSION_CHECK(6,0,0)
        // Qt 5 includes resize margins in the compositor's window geometry.
        // Continue the surface through those margins so the bottom corners
        // fall at the visible edge, while keeping the resize targets intact.
        const int x=0, w=window()->width()+2*edge();
        g.setPen(Qt::NoPen);
        g.setBrush(QGuiApplication::palette().color(QPalette::Window));
        g.drawRoundedRect(QRectF(x,header/2,w,header/2+window()->height()+edge()),
            maximized()?0:8,maximized()?0:8);
#else
        const auto w=window()->width();
        const int x=edge();
        if(!maximized()){
            // Use the existing resize insets. Moving the content origin while
            // Qt is resizing can reveal old buffer contents for a frame.
            g.setBrush(Qt::NoBrush);
            for(int i=edge()-1;i>=0;--i){
                g.setPen(QPen(QColor(14,27,47,(active?5:3)*(edge()-i)),1));
                g.drawRoundedRect(QRectF(x-i-.5,.5,w+2*i+1,header+window()->height()+i),8+i,8+i);
            }
        }
#endif
        g.setBrush(bg);
        g.setPen(Qt::NoPen);
        g.drawRoundedRect(QRectF(x,0,w,header),maximized()?0:8,maximized()?0:8);
        g.fillRect(x,header/2,w,header/2,bg);
        g.fillRect(x,header-1,w,1,QColor(0,0,0,dark?65:15));
        QPainterPath clip;
        clip.addRoundedRect(QRectF(x,0,w,header+10),maximized()?0:8,maximized()?0:8);
        g.setClipPath(clip);
        for(int i=0;i<3;++i) {
            g.save();
            const bool over=hover==i && enabled(i);
            const int left=slotX(i);
            if(light[i]>0) {
                auto tint=i==0?QColor(pressed==i?"#ae281b":"#c42b1c"):
                     (dark?QColor(255,255,255,pressed==i?14:25):QColor(0,0,0,pressed==i?10:20));
                tint.setAlphaF(tint.alphaF()*light[i]);
                g.setPen(Qt::NoPen);
                g.setBrush(tint);
                g.drawRoundedRect(QRectF(left+1,1,buttonWidth-2,header-2),5,5);
            }
            g.translate(left+buttonWidth/2.0-8, header/2.0-8);
            g.setOpacity(!enabled(i)?0.28:(active||over?1:0.68));
            g.setBrush(Qt::NoBrush);
            g.setPen(QPen(QColor(dark||(i==0 && light[i]>.48)?"#ffffff":"#191919"),1.0,Qt::SolidLine,Qt::RoundCap,Qt::RoundJoin));
            if(i==0){g.drawLine(QLineF(3.5,3.5,12.5,12.5));g.drawLine(QLineF(12.5,3.5,3.5,12.5));}
            if(i==1)g.drawLine(QLineF(3.5,8.5,12.5,8.5));
            if(i==2) {
                if (maximized()) {
                    g.drawRoundedRect(QRectF(3.5,5.5,7,7),1.25,1.25);
                    QPainterPath back(QPointF(5.5,5));
                    back.quadTo(5.5,3.5,7,3.5);back.lineTo(11,3.5);back.quadTo(12.5,3.5,12.5,5);back.lineTo(12.5,9);back.quadTo(12.5,10.5,11,10.5);
                    g.drawPath(back);
                } else g.drawRoundedRect(QRectF(3.5,3.5,9,9),1.4,1.4);
            }
            g.restore();
        }
        if(w>180) {
            g.setOpacity(active?1:0.62);
            QIcon icon=window()->icon();
            const bool hasIcon=!icon.isNull();
            if(hasIcon)icon.paint(&g,QRect(x+16,(header-16)/2,16,16));
            const int offset=hasIcon?48:16;
            const int available=w-offset-3*buttonWidth-8;
            if(available<=0)return;
            QFont f=QGuiApplication::font();
            f.setPixelSize(12);
            f.setWeight(QFont::Normal);
            g.setFont(f);
            g.setPen(QColor(dark?"#efeff0":"#191919"));
            const QString title=g.fontMetrics().elidedText(window()->title(),Qt::ElideRight,available);
            g.drawText(QRect(x+offset,0,available,header),Qt::AlignLeft | Qt::AlignVCenter,title);
        }
    }
};
class SonomaDecorationPlugin final:public QWaylandDecorationPlugin {
    Q_OBJECT
    Q_PLUGIN_METADATA(IID QWaylandDecorationFactoryInterface_iid FILE "sonoma.json")
public:
    QWaylandAbstractDecoration* create(const QString &key,const QStringList &) override {
        return key.compare("sonoma",Qt::CaseInsensitive)==0 ? new CaptionButtons : nullptr;
    }
};
#include "sonoma.moc"
