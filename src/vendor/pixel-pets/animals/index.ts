// Copied from pixel-pets (github.com/yobazy/pixel-pets/src/animals/index.ts). Don't edit here: change pixel-pets, then run its sync.sh.
/**
 * The second wave of animals (2026-11-10), and the two ghosts (2026-11-25), one file each. Each file holds the
 * animal's frames, coats, size, pace and where hats, glasses and collars sit.
 * Apps choose which to offer; none are shown anywhere until an app lists them.
 */
import { BUNNY } from './bunny.ts';
import { FOX } from './fox.ts';
import { HAMSTER } from './hamster.ts';
import { PENGUIN } from './penguin.ts';
import { OWL } from './owl.ts';
import { BEAR } from './bear.ts';
import { RACCOON } from './raccoon.ts';
import { HEDGEHOG } from './hedgehog.ts';
import { AXOLOTL } from './axolotl.ts';
import { CAPYBARA } from './capybara.ts';
import { GHOST } from './ghost.ts';
import { STROBE } from './strobe.ts';

export const MORE_ANIMALS = {
  bunny: BUNNY,
  fox: FOX,
  hamster: HAMSTER,
  penguin: PENGUIN,
  owl: OWL,
  bear: BEAR,
  raccoon: RACCOON,
  hedgehog: HEDGEHOG,
  axolotl: AXOLOTL,
  capybara: CAPYBARA,
  // The ghost (2026-11-25), not shown in any app yet.
  ghost: GHOST,
  // The strobe ghost from ghosts.fyi (2026-11-25), not shown in any app yet.
  strobe: STROBE,
};
