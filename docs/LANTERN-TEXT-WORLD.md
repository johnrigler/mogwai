# Lantern: the making of Mogwai (魔鬼)

Status: design notes from the December 23, 2026 discussion. No game
implementation is requested by this document. Treat it as an optional
Mogwai/Lantern tool, not a requirement of the native shell.

## The visual language

Eagle Mountain Lake, the earlier text landscape, is the inspiration rather
than a required asset. The original image may be in the owner's IPFS store;
do not spend time recovering it just to implement this idea. IPFS, Chisel
and blockchain publication are explicitly not requirements for this game.

The world is a strictly two-dimensional, rectangular, monospace manuscript.
Its characters are the things in the landscape, not labels placed over
conventional graphics. Build the visual form first; linguistic readability
is secondary to preserving the boxy form. Chinese, English ASCII and
other scripts can coexist. Letters can carry meaning, form fragments, or
simply be the texture of the terrain.

A conceptual still frame (not a level file or a display-width guarantee):

```text
山 山 山 丘                       丘 山 山
山 山 丘       the desert          丘 山
山 丘      stretched beneath          丘
             the winter sun
         鷹                   川 川 川
                         川 川
     and the wind    川 川
川 川 川     across the prairie
```

Visual properties are part of the language:

- Heavy, dense strokes for 山 (mountain); slightly lighter 丘 (hill).
- Light or sparse strokes, nearly disappearing into dots, for prairie
  and grass. ASCII letters can replace these dots as texture.
- Thin blue markings for 川 (river) or 水 (water); sand, stones and
  other terrain use their own colors and stroke weight.
- Animals are recognizable characters, e.g. 鷹 for eagle. Moving or
  airborne characters may be about twice the size of their grounded form.
- A readable setting brings faint letters forward through contrast,
  without changing their coordinates, wrapping them into paragraphs,
  erasing other terrain or switching to a separate reformatted page.
  The whole image stays visible in both modes.

A still scene can be a small self-contained Bash script or function:
the character placement and ANSI color/weight rules together reproduce
the artwork. This follows the existing ALP/Daisy tradition of inspectable
shell function snapshots. The terminal is a useful reference renderer;
a UTF-8 terminal typically allocates two display columns for CJK glyphs
and one for ASCII, so logical coordinates and display widths must be
handled explicitly. Do not assume that character count equals column
count or that all terminal fonts/styles behave identically. Rare
glyphs may need a fixed outline/font fallback. A later browser renderer
may use fixed-position Unicode text, classic vanilla JavaScript and
CSS or SVG; no mandatory framework, server, Node runtime or image
assets. It can animate size/opacity smoothly and export a still image,
but should preserve the same grid placement.

## Movement and the eagle

The user navigates the viewpoint, not necessarily the bird. Moving the
background reveals contiguous new landscape and new text. The viewpoint
remains top-down and rectangular; no perspective or conventional
illustrated sprites are required.

The eagle is autonomous. It can rest, take flight (larger glyph), travel
into newly revealed territory, choose a valid landing square, land
(ground-sized glyph), gather a component, carry it and deposit it.
As the user scrolls away, the eagle can leave the view and fly toward
a new landing spot. Animate this movement instead of abruptly moving
the glyph when feasible. The eagle's path is a story told through the
scene, not a direct-player-control requirement.

## The first story: linguistic creation

The eagle gathers the parts of Mogwai from the world. Dropping compatible
parts on the same square physically combines their glyphs; subtraction
can also separate a composite into its constituents. Make the merging
itself visible in the landscape. The characters should become the
objects they express without a separate lesson screen.

A first illustrative crafting sequence:

1. 𣎳 + 𣎳 → 𣏟 (a duplicated hemp/fiber component).
2. 广 + 𣏟 → 麻 (the hemp component beneath the shelter).
3. 麻 + 鬼 → 魔 (the demon character).
4. 魔 + 鬼 → 魔鬼 (two-character compound, Mogwai). This is not a
   single additional Chinese character; animate it as an assembled
   creature/name.

Reverse operations can leave a shelter 广 after collecting the hemp,
or release 鬼 after removing 麻 from 魔. The encounter-by-encounter
assembly is a fictional dramatization of character structure.
In conventional etymology 麻 is the phonetic component of 魔 and 鬼
is its semantic component; do not teach a fabricated historical or
causal story about hemp creating demons. The imagery of hemp beneath
a shelter is a useful visual interpretation, not a claim that every
stroke or story event describes a historical action.

References for checking glyph structure and historical interpretations:
[魔](https://ctext.org/dictionary.pl?char=%E9%AD%94&if=en),
[麻](https://www.shuowen.org/view/4512),
[𣏟](https://www.shuowen.org/view/4509),
[𣎳](https://ctext.org/dictionary.pl?char=%F0%A3%8E%B3&if=gb).
Use independent, original terrain and artwork; related existing
character-puzzle games are inspiration, not a design to reproduce.

The assembled Mogwai becomes an autonomous creature. The first episode
could end at awakening, or Mogwai could follow, chase, assist the
eagle, collect other objects or leave for new territory. Decide behavior
later. The compelling part is witnessing a linguistic entity emerge
from pieces of the world.

## Future prototype boundaries

First make a small original terrain with a camera, one eagle, a few
fixed-coordinate ingredients and the visible sequence of merges.
A browser tool can support drag, touch or keyboard camera motion and
contrast mode; a shell still-frame renderer can remain independently
useful. Keep the state changes deterministic enough to inspect/debug.
No network, accounts, money, external storage or native privileges
are needed for the prototype. Add more stories, scripts and craft rules
only after the first scene communicates the idea.
