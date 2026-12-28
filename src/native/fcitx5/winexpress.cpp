// Minimal Fcitx 5 ABI glue for the GNOME Shell expression picker.
// Only accept one submission from the shell that requested a caret rectangle.
// Never read surrounding text, synthesize keystrokes or track the clipboard.
#include <fcitx/addoninstance.h>
#include <fcitx/addonfactory.h>
#include <fcitx/addonmanager.h>
#include <fcitx/instance.h>
#include <fcitx/inputcontext.h>
#include <fcitx/inputpanel.h>
#include <fcitx-module/dbus/dbus_public.h>
#include <fcitx-utils/capabilityflags.h>
#include <fcitx-utils/dbus/objectvtable.h>
#include <fcitx-utils/dbus/servicewatcher.h>
#include <chrono>
#include <cmath>
#include <memory>
#include <vector>
using namespace fcitx;

class Express final : public AddonInstance, public dbus::ObjectVTable<Express> {
    using Clock=std::chrono::steady_clock;
    Instance *instance;
    std::unique_ptr<dbus::ServiceWatcher> watcher;
    std::unique_ptr<dbus::ServiceWatcherEntry> ownerWatch;
    std::string shell;
    TrackableObjectReference<InputContext> target;
    Clock::time_point expires{};
    int32_t number = 0;
    bool allowed() const {
        return !shell.empty() && currentMessage() && currentMessage()->sender()==shell;
    }
    static bool editable(InputContext *ic) {
        return ic && ic->hasFocus() &&
            !ic->capabilityFlags().testAny(CapabilityFlag::PasswordOrSensitive) &&
            ic->inputPanel().clientPreedit().empty() && ic->inputPanel().preedit().empty();
    }
    std::vector<int32_t> begin() {
        if (!allowed()) return {};
        target.unwatch();
        auto *ic = instance->lastFocusedInputContext();
        if (!ic || !ic->hasFocus()) return {};
        if (ic->capabilityFlags().testAny(CapabilityFlag::PasswordOrSensitive)) return {-1};
        if (!editable(ic)) return {-2};
        expires=Clock::now()+std::chrono::minutes(3);
        target=ic->watch();
        number=number==INT32_MAX?1:number+1;
        const auto &r=ic->cursorRect();
        return {number,r.left(),r.top(),r.width(),r.height(),
                ic->capabilityFlags().test(CapabilityFlag::RelativeRect)?1:0,
                static_cast<int32_t>(std::round(ic->scaleFactor()*1000))};
    }
    int32_t insert(int32_t ticket,const std::string &s) {
        auto *ic=target.get();
        if (!allowed() || !ticket || number!=ticket || !ic || Clock::now()>expires) return -1;
        if (s.empty() || s.size()>16384 || s.find_first_of("\r\n\t\x1b")!=s.npos ||
            s.find("\xe2\x80\xa8")!=s.npos || s.find("\xe2\x80\xa9")!=s.npos) return -1;
        for (unsigned char c:s) if(c<32||c==127)return -1;
        if (!ic->hasFocus())return 0;
        if (instance->lastFocusedInputContext()!=ic || !editable(ic))return -1;
        target.unwatch();
        ic->commitString(s);
        return 1;
    }
    void cancel(int32_t ticket) {
        if(allowed() && ticket==number) target.unwatch();
    }
    FCITX_OBJECT_VTABLE_METHOD(begin, "Begin", "", "ai");
    FCITX_OBJECT_VTABLE_METHOD(insert, "Insert", "is", "i");
    FCITX_OBJECT_VTABLE_METHOD(cancel, "Cancel", "i", "");
public:
    explicit Express(Instance *i):instance(i) {
        auto *module=i->addonManager().addon("dbus",true);
        if (!module) return;
        auto *connection=module->call<fcitx::IDBusModule::bus>();
        if (!connection) return;
        watcher=std::make_unique<dbus::ServiceWatcher>(*connection);
        ownerWatch=watcher->watchService("org.gnome.Shell",[this](auto&,auto&,const auto &name){
            shell=name; target.unwatch();
        });
        connection->addObjectVTable("/local/winbar/Express","local.winbar.Express1",*this);
    }
};
class ExpressFactory final : public AddonFactory {
public:
    AddonInstance *create(AddonManager *m) override { return new Express(m->instance()); }
};
FCITX_ADDON_FACTORY_V2(winexpress, ExpressFactory)
