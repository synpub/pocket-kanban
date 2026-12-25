import type { Color } from '../model/types';
import type { Settings } from '../settings/settings';

/** The style sheet does the rest. `board` is the color of the open board, if it has its own. */
export function applyAppearance({ theme, color, density, width }: Settings, board: Color | null = null): void {
  Object.assign(document.documentElement.dataset, { theme, color: board ?? color, density, width });
}
