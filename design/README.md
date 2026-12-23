# Design assets

Kept for development. Nothing here is imported by `src/`, so none of it is in
the Even Hub build.

- `group-icons/`: 11x11 pixel icons for camera groups (favorites, search,
  highway, ferry, airport), tried to the left of the group name on the glasses.
  At 22x22 an icon needs one image container, and the group name and list need
  about 18 px more indent. `groupSymbol.ts` picks the icon for a group.
