import { describe, expect, it } from 'vitest';
import { parseCode } from '../src/generator/code';
import { findPreset, generateForPreset } from '../src/generator/presets';

/**
 * What some shared codes give, written down. A code in a link must give the same puzzle for ever, so
 * if a change to the solver or the generator breaks this test, either undo that or raise CODE_VERSION.
 */
const PINNED: readonly { code: string; par: number; text: readonly string[] }[] = [
  {
    code: '2e1',
    par: 7,
    text: [
      '    ####',
      '    #  #',
      '   ##..#',
      '   #   #',
      '   # $ #',
      '#### @ #',
      '#  # $ #',
      '#      #',
      '########',
    ],
  },
  {
    code: '2eacm9',
    par: 8,
    text: ['##########', '# @  ##  #', '# $$ ##  #', '#.       #', '####   . #', '   #######'],
  },
  {
    code: '2e1u5hvr4',
    par: 9,
    text: [
      '##########',
      '#   .    #',
      '# .      #',
      '#      # #',
      '# $    ###',
      '#      $@#',
      '#     ## #',
      '##########',
    ],
  },
  {
    code: '2m2',
    par: 14,
    text: [
      '    #######',
      '#####. .  #',
      '#@$       #',
      '###    # ##',
      '# $ $  #  #',
      '#    .    #',
      '###########',
    ],
  },
  {
    code: '2macm9',
    par: 15,
    text: [
      ' ##########',
      ' # .  ##  #',
      ' #    ##  #',
      ' ##.   ## #',
      '### $ $ $ #',
      '# . @     #',
      '###########',
    ],
  },
  {
    code: '2m1u5hvr5',
    par: 13,
    text: [
      '###########',
      '# . ##    #',
      '#.        #',
      '##        #',
      '#   ##$.  #',
      '#   ##@$  #',
      '# $   #   #',
      '#  #      #',
      '###########',
    ],
  },
  {
    code: '2h3',
    par: 14,
    text: [
      '#########',
      '#@$..  .#',
      '# $# $  ##',
      '##.##  $ #',
      '## ## $ .#',
      '#  ##    #',
      '#        #',
      '##########',
    ],
  },
  {
    code: '2hacm9',
    par: 20,
    text: [
      ' ######',
      ' #   @#',
      ' #$$$$#',
      ' #    #',
      '##    ##',
      '#   ...#',
      '#      #',
      '#    . #',
      '########',
    ],
  },
  {
    code: '2h1u5hvr6',
    par: 12,
    text: [
      '  ######',
      '  #    ##',
      '###     #',
      '#     $@#',
      '# .  $$ #',
      '#   #.  #',
      '#.$. ## #',
      '#    ## #',
      '#########',
    ],
  },
  {
    code: '2x4',
    par: 25,
    text: [
      '##########',
      '#.##     #',
      '#$##$$$  #',
      '#+$      #',
      '###      #',
      '###      #',
      '#  .     #',
      '# .  .   #',
      '##########',
    ],
  },
  {
    code: '2xacm9',
    par: 16,
    text: [
      '###########',
      '#  $ . ##@#',
      '#.   $ ##$#',
      '#  $     .#',
      '#    $    #',
      '#      .  #',
      '# .   ##  #',
      '#         #',
      '###########',
    ],
  },
  {
    code: '2x1u5hvr7',
    par: 16,
    text: [
      '###########',
      '#   . #   #',
      '# # $$#   #',
      '# # # #   #',
      '#     .   #',
      '# $  #   .#',
      '# .$@#    #',
      '##        #',
      ' ##########',
    ],
  },
];

describe('puzzle codes keep giving the same puzzle', () => {
  it.each(PINNED)(
    '$code',
    ({ code, par, text }) => {
      const { preset, seed } = parseCode(code)!;
      const puzzle = generateForPreset(seed, findPreset(preset)!)!;
      expect(puzzle.candidate.text.split('\n')).toEqual(text);
      expect(puzzle.candidate.minPushes).toBe(par);
    },
    60_000,
  );
});
