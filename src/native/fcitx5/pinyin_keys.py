"""Prepare the Pinyin navigation and global language switch keys."""
from pathlib import Path

def with_navigation(before):
    keys=(Path(__file__).parent/'keys.conf').read_bytes()
    if any(section in before.splitlines() for section in keys.splitlines() if section.startswith(b'[')):
        raise ValueError('已有自定义拼音选词键，请保留。')
    start=before.index(b'# [PrevPage]\n')
    end=before.index(b'# [CurrentCandidate]\n',start)
    if any(line and not line.startswith(b'# ') for line in before[start:end].splitlines()):
        raise ValueError('拼音选词键之间存在其他自定义配置。')
    return before[:start]+keys.strip()+b'\n\n'+before[end:]

def with_layout_keys(before):
    """Keep Shift available after English was selected from the panel."""
    current = b'[Hotkey/TriggerKeys]\n0=Control+space\n\n[Hotkey/AltTriggerKeys]\n0=Shift_L\n1=Shift_R\n'
    if before.count(current) != 1 or before.count(b'[Hotkey]\n')!=1 or b'AltTriggerKeys=' in before:
        raise ValueError("已有其他输入法快捷键，保留用户修改。")
    # Omitting this key makes Fcitx insert its default (Shift_L) again.
    before=before.replace(b'[Hotkey]\n', b'[Hotkey]\nAltTriggerKeys=\n')
    return before.replace(current, b'[Hotkey/TriggerKeys]\n0=Control+space\n1=Shift_L\n2=Shift_R\n')
