// Follow the desktop preference across all monitors. The geometry and the
// action objects stay in place while Shell replaces its own theme.
import Gio from 'gi://Gio';
import St from 'gi://St';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const file=Gio.File.new_for_uri(import.meta.url).get_parent().get_child('colors.css');
const theme=()=>St.ThemeContext.get_for_stage(global.stage).get_theme();
export const isNight=()=>St.Settings.get().color_scheme===St.SystemColorScheme.PREFER_DARK;

export function attachPalette(quick,undo) {
    const shell=St.Settings.get();
    const root=Main.uiGroup;
    theme().load_stylesheet(file);
    const update=()=>{
        if(isNight())root.add_style_class_name('win-night');
        else root.remove_style_class_name('win-night');
    };
    const signal=shell.connect('notify::color-scheme',update);
    // In the GNOME user session 'default' still selects a dark Shell.
    // Only make the user's explicit off-click light. Leave external writes
    // and the native toggle's accessibility, action and transition intact.
    const mode=quick._darkMode?.quickSettingsItems?.[0];
    const prefs=new Gio.Settings({schema_id:'org.gnome.desktop.interface'});
    const off=mode?.connect_after('clicked',()=>{
        if(prefs.get_string('color-scheme')==='default' && prefs.is_writable('color-scheme'))
            prefs.set_string('color-scheme','prefer-light');
    });
    update();
    undo.push(()=>{
        if(off)mode.disconnect(off);
        shell.disconnect(signal);
        root.remove_style_class_name('win-night');
        theme().unload_stylesheet(file);
    });
}
