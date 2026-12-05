# Custom icon overrides

Drop a file here named after an icon in the registry (see `NAMES` in `build-icons.py`, e.g. `sound-on.svg` or
`sound-on.png`) and run `python3 build-icons.py` (or `python3 build-release.py`). A same-named file here wins over the
default Lucide icon.

* `.svg` files should be 24x24 and use `stroke="currentColor"` / `fill="currentColor"` so they follow the theme.
* `.png` files are drawn through a CSS mask, so only their alpha channel matters; the colour comes from the theme.

This folder ships empty by default: the site uses [Lucide](https://lucide.dev) (ISC) icons.
