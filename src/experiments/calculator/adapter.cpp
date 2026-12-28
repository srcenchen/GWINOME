// SPDX-License-Identifier: GPL-2.0-or-later
// Per-process, main-thread adapter to Microsoft Calculator's MIT-licensed CalcManager.
#include "CalculatorManager.h"
#include "ExpressionCommandInterface.h"
#include "CalculatorResource.h"
#include "Command.h"
using namespace CalculationManager;
using namespace std;
class Resources final : public IResourceProvider {
public:
    wstring GetCEngineString(wstring_view key) override {
        static const unordered_map<wstring,wstring> entries={
#include "strings.inc"
        };
        auto i=entries.find(wstring(key));
        return i==entries.end()?L"":i->second;
    }
};
class Screen final : public ICalcDisplay {
public:
    wstring value=L"0",expression;
    vector<wstring> memory;
    bool error=false,full=false,program=false;
    unsigned parens=0;
    Resources resources;
    CalculatorManager core{this,&resources};
    wstring text;
    Screen(){core.SetStandardMode();}
    void SetPrimaryDisplay(const wstring& s,bool e) override {value=s;error=e;}
    void SetIsInError(bool e) override {error=e;}
    void SetExpressionDisplay(const shared_ptr<vector<pair<wstring,int>>>& ts,const shared_ptr<vector<shared_ptr<IExpressionCommand>>>&) override {
        expression.clear();
        if(ts)for(const auto& token:*ts)expression+=token.first;
    }
    void SetParenthesisNumber(unsigned n) override {parens=n;}
    void OnNoRightParenAdded() override {}
    void MaxDigitsReached() override {full=true;}
    void BinaryOperatorReceived() override {}
    void OnHistoryItemAdded(unsigned) override {}
    void SetMemorizedNumbers(const vector<wstring>& numbers) override {memory=numbers;}
    void MemoryItemChanged(unsigned) override {}
    void InputChanged() override {}
    wstring read(int what,unsigned index){
        switch(what){
        case 0:return value;
        case 1:return expression;
        case 2:return index<memory.size()?memory[index]:L"";
        case 3:case 4:
            if(!program&&index<core.GetHistoryItems().size()){
                const auto& v=core.GetHistoryItem(index)->historyItemVector;
                return what==3?v.expression:v.result;
            }
            break;
        case 5:if(program&&(index==16||index==10||index==8||index==2)&&!error)
            return core.GetResultForRadix(index,64,true);
        }
        return L"";
    }
    // Recover the original operations, including scientific operands. Never
    // parse the localized formula or round the displayed number a second time.
    void recall(unsigned n){
        if(program||n>=core.GetHistoryItems().size()){full=true;return;}
        const auto saved=core.GetHistoryItems();
        const auto& v=saved.at(n)->historyItemVector;
        vector<int> keys;
        if(v.spCommands)for(const auto& c:*v.spCommands){
            if(auto op=dynamic_pointer_cast<IOpndCommand>(c)){
                bool sign=op->IsNegative();
                if(op->GetCommands())for(int code:*op->GetCommands()){
                    keys.push_back(code);
                    if(sign&&code!=int(Command::Command0)){
                        keys.push_back(int(Command::CommandSIGN));sign=false;
                    }
                }
            }else if(auto op=dynamic_pointer_cast<IUnaryCommand>(c)){
                if(op->GetCommands())for(int code:*op->GetCommands())keys.push_back(code);
            }else if(auto op=dynamic_pointer_cast<IBinaryCommand>(c)){
                keys.push_back(op->GetCommand());
            }else if(auto op=dynamic_pointer_cast<IParenthesisCommand>(c)){
                keys.push_back(op->GetCommand());
            }else{full=true;return;}
        }
        if(keys.empty()){full=true;return;}
        const auto degree=core.GetCurrentDegreeMode();
        core.SendCommand(Command::CommandCLEAR);
        for(int code:keys)core.SendCommand(Command(code));
        if(keys.back()!=int(Command::CommandEQU))core.SendCommand(Command::CommandEQU);
        if(degree!=core.GetCurrentDegreeMode())core.SendCommand(degree);
        core.ClearHistory();
        core.SetHistoryItems(saved);
        // A stored result takes precedence over a rerun with changed settings.
        if(error||value!=v.result)full=true;
    }
    void send(int id,unsigned n){
        full=false;
        switch(id){
        case 330:core.MemorizeNumber();break;
        case 331:if(n<memory.size())core.MemorizedNumberLoad(n);break;
        case 332:if(n==0||n<memory.size())core.MemorizedNumberAdd(n);break;
        case 333:if(n==0||n<memory.size())core.MemorizedNumberSubtract(n);break;
        case 334:core.MemorizedNumberClearAll();break;
        case 335:if(n<memory.size()){core.MemorizedNumberClear(n);core.SetMemorizedNumbersString();}break;
        case 342:recall(n);break;
        case 340:if(!program)core.ClearHistory();break;
        case 341:if(!program)core.RemoveHistoryItem(n);break;
        case 200:case 201:case 209:
            program=id==209;
            core.SendCommand(Command(id));
            core.SetMemorizedNumbersString();
            break;
        case 313:case 314:case 315:case 316:
            if(program)core.SetRadix(RadixType(id-313));
            break;
        default:core.SendCommand(Command(id));
        }
    }
};
extern "C" {
    Screen* calc_create() noexcept{try{return new Screen;}catch(...){return nullptr;}}
    void calc_free(Screen* s) noexcept{delete s;}
    int calc_send(Screen* s,int id,unsigned n) noexcept{
        try{s->send(id,n);return s->full?1:0;}
        catch(...){return -1;}
    }
    int calc_count(Screen* s,int which) noexcept{
        if(which==0)return s->error;
        if(which==1)return int(s->memory.size());
        if(which==2)return s->program?0:int(s->core.GetHistoryItems().size());
        return int(s->parens);
    }
    const wchar_t* calc_read(Screen* s,int what,unsigned n,size_t* length) noexcept{
        static_assert(sizeof(wchar_t)==4);
        try{s->text=s->read(what,n);}catch(...){s->text.clear();}
        *length=s->text.size();
        return s->text.c_str();
    }
}
