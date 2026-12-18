import { useEffect, useEffectEvent } from 'react';
import { desktop, type MenuCommand } from '../../lib/desktop';

/**
 * Desktop: the app's menus send commands, such as File › Save, to the document on the
 * active side. `onCommand` can change from one render to the next; the latest one is used.
 */
export function useDesktopMenu(active: boolean, onCommand: (command: MenuCommand) => void) {
  const onMenuCommand = useEffectEvent(onCommand);
  useEffect(() => {
    if (!desktop || !active) return;
    return desktop.onMenu(onMenuCommand);
  }, [active]);
}
