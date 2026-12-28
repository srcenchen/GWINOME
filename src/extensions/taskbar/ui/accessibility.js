import Gio from 'gi://Gio';
import St from 'gi://St';

const schema = Gio.SettingsSchemaSource.get_default()?.lookup('org.gnome.desktop.a11y.interface', true);
const preferences = schema?.has_key('reduced-motion') ? new Gio.Settings({settings_schema: schema}) : null;

export function prefersReducedMotion() {
    if (St.ReducedMotion)
        return St.Settings.get().reduced_motion === St.ReducedMotion.REDUCE;
    return preferences?.get_string('reduced-motion') === 'reduce';
}
