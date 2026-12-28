// Fcitx 5 user module. Store only a temporary cursor rectangle, never composition text.
#include <fcitx/addoninstance.h>
#include <fcitx/addonfactory.h>
#include <fcitx/addonmanager.h>
#include <fcitx/instance.h>
#include <fcitx/inputcontext.h>
#include <fcitx/inputpanel.h>
#include <fcitx/event.h>
#include <vector>
#include <algorithm>
#include <cmath>
#include <fcitx-utils/capabilityflags.h>

using namespace fcitx;
class PinyinAnchor final : public AddonInstance {
    std::vector<std::unique_ptr<HandlerTableEntry<EventHandler>>> watchers;
    TrackableObjectReference<InputContext> owner;
    Rect origin;
    double scale = 1.;
    bool updating = false;
public:
    explicit PinyinAnchor(Instance *instance) {
        auto listen = [this,instance](EventType type, EventHandler cb) {
            watchers.emplace_back(instance->watchEvent(type, EventWatcherPhase::PreInputMethod, std::move(cb)));
        };
        for (auto t : {EventType::InputContextFocusOut, EventType::InputContextReset,
                       EventType::InputContextInputMethodDeactivated, EventType::InputContextCommitString,
                       EventType::InputContextCommitStringWithCursor}) {
            listen(t,[this](Event &e){
                if (owner.get() == static_cast<InputContextEvent&>(e).inputContext()) owner.unwatch();
            });
        }
        listen(EventType::InputContextUpdatePreedit,[this,instance](Event &e){
            auto *ic = static_cast<InputContextEvent&>(e).inputContext();
            if (ic->inputPanel().clientPreedit().empty()) {
                if (owner.get()==ic) owner.unwatch();
                return;
            }
            if (owner.get() == ic || !ic->hasFocus()) return;
            const auto method=instance->inputMethod(ic);
            if (method!="pinyin" && method!="rime") return;
            origin = ic->cursorRect();
            scale = ic->scaleFactor();
            owner = ic->watch();
        });
        listen(EventType::InputContextCursorRectChanged,[this](Event &e){
            auto *ic = static_cast<InputContextEvent&>(e).inputContext();
            if (updating || owner.get()!=ic || !ic->hasFocus()) return;
            // A few clients only send their first valid coordinates after the first key.
            const auto rect=ic->cursorRect();
            const double nextScale=ic->scaleFactor();
            const bool relative=ic->capabilityFlags().test(CapabilityFlag::RelativeRect);
            if (relative && scale>0 && nextScale>0 && nextScale!=scale) {
                const double ratio=nextScale/scale;
                origin.setPosition(std::lround(origin.left()*ratio),std::lround(origin.top()*ratio));
                origin.setSize(rect.width(),rect.height());
                scale=nextScale;
            }
            // An old absolute IBus rectangle can arrive before the new window
            // position. Don't lock it across a change of line or monitor.
            const int line=std::max(8,rect.height());
            const int limit=std::max(8,static_cast<int>(ic->inputPanel().clientPreedit().textLength())+2)*line;
            if (origin.height()<=0 || scale!=nextScale ||
                (!relative && (std::abs(rect.top()-origin.top())>line*2 ||
                 std::abs(rect.left()-origin.left())>limit ||
                 rect.left()<origin.left()-line))) {
                origin=rect;
                scale=nextScale;
                return;
            }
            if (ic->cursorRect() == origin) return;
            updating=true;
            ic->setCursorRect(origin, scale);
            updating=false;
        });
    }
};
class AnchorFactory final : public AddonFactory {
public:
    AddonInstance *create(AddonManager *m) override { return new PinyinAnchor(m->instance()); }
};
FCITX_ADDON_FACTORY_V2(pinyinanchor, AnchorFactory)
