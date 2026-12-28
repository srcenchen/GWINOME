#pragma once
#include <QApplication>
#include <QAccessibilityHints>
#include <QAbstractItemView>
#include <QScrollArea>
#include <QScrollBar>
#include <QTextEdit>
#include <QWheelEvent>
#include <QPointer>
#include <algorithm>
#include <cmath>
#include "curve.h"

// Only a pixel-scrolling QWidget viewport gets a wheel trajectory. Keep
// custom renderers, discrete selectors, trackpads and shortcuts native.
class WidgetWheel final: public QObject {
    QPointer<QScrollBar> bar;
    QElapsedTimer elapsed;
    QVariantAnimation animation;
    WheelCurve curve{};
    int last=0;
    qint64 now() const {return elapsed.nsecsElapsed()/1000;}
    void cancel(){animation.stop();bar.clear();curve={};}
    void frame(){
        if(!bar||!bar->isVisible()||bar->isSliderDown()||bar->value()!=last){cancel();return;}
        last=qRound(wheel_at(curve,now()));
        bar->setValue(last);
    }
public:
    explicit WidgetWheel(QObject *parent):QObject(parent){
        elapsed.start();
        animation.setDuration(174);
        animation.setStartValue(0.0);animation.setEndValue(1.0);
        connect(&animation,&QVariantAnimation::valueChanged,this,[this](){frame();});
        connect(&animation,&QVariantAnimation::finished,this,[this](){
            if(bar&&bar->value()==last&&!bar->isSliderDown())bar->setValue(qRound(curve.goal));
            cancel();
        });
    }
    bool eventFilter(QObject *target,QEvent *event) override {
        if(event->type()!=QEvent::Wheel)return false;
        auto *w=static_cast<QWheelEvent *>(event);
        auto *viewport=qobject_cast<QWidget*>(target);
        if(!viewport)return false;
        auto *area=qobject_cast<QAbstractScrollArea*>(viewport->parentWidget());
        if(!area||area->viewport()!=viewport)return false;
        auto *v=area->verticalScrollBar();
        if(!v||!v->isVisible()||v->isSliderDown()||!v->isEnabled()||
           !w->pixelDelta().isNull()||w->angleDelta().x()!=0||w->angleDelta().y()==0||
           w->phase()!=Qt::NoScrollPhase||w->modifiers()!=Qt::NoModifier||
           w->buttons()!=Qt::NoButton || !QApplication::wheelScrollLines()){
            if(v==bar)cancel();
            return false;
        }
#if QT_VERSION >= QT_VERSION_CHECK(6,12,0)
        if(QGuiApplication::styleHints()->accessibility()->motionPreference()==Qt::MotionPreference::ReducedMotion){
            cancel();return false;
        }
#endif
        auto *view=qobject_cast<QAbstractItemView*>(area);
        if(view?view->verticalScrollMode()!=QAbstractItemView::ScrollPerPixel:
           !qobject_cast<QScrollArea*>(area)&&!qobject_cast<QTextEdit*>(area))return false;
        if(v->pageStep()<16||v->minimum()>=v->maximum())return false;
        const double amount=-w->angleDelta().y()/120.0;
        const double unit=std::min(double(v->pageStep()),double(v->singleStep())*QApplication::wheelScrollLines());
        const int origin=v->value();
        if(!unit||(origin<=v->minimum()&&amount<0)||(origin>=v->maximum()&&amount>0)){
            if(bar==v)cancel();
            return false;
        }
        if(v!=bar||origin!=last)cancel();
        animation.stop();bar=v;last=origin;
        curve=wheel_step(curve,now(),origin,amount*unit,v->minimum(),v->maximum());
        animation.start();
        w->accept();
        return true;
    }
};
