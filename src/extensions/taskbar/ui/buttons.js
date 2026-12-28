// GNOME 50 named these flags by button number. Undefined flags would
// silently coerce the mask to zero and suppress every pointer click.
import St from 'gi://St';

const masks = St.ButtonMask;
export const primary = masks.PRIMARY ?? masks.ONE;
export const middle = masks.MIDDLE ?? masks.TWO;
export const secondary = masks.SECONDARY ?? masks.THREE;
