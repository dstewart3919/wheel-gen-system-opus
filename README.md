# Wheel Gen System Opus

A 3D generator for car and truck wheels: rims, tires, brake rotors and calipers. Everything is procedural geometry built in the browser with three.js.

Live: https://dstewart3919.github.io/wheel-gen-system-opus/

## What it does

- **Rims**: 55 designs with sliders for spokes, twist, concave, milled pockets, lip, offset, lugs, beadlock and a second spoke layer.
- **Tires**: 14 treads, any size, load squash, your own sidewall lettering.
- **Brakes**: plain, drilled, slotted, J-hook and arc-slot rotors, a drum brake, and six caliper types. Auto-fit keeps the caliper clear of the spokes.
- **Materials**: 823 materials from [material-manager](https://github.com/dstewart3919/material-manager), usable on every rim and brake part.
- **Export**: GLB in meters, PNG picture, and a text recipe that rebuilds the wheel.

## Run it

No build step. Serve the folder and open it, for example `python3 -m http.server`. Opening `index.html` directly from disk will not work, because browsers block modules there. three.js 0.160.0 and the fonts load from a CDN.

## Files

| File | What is in it |
|---|---|
| `js/mesher.js` | Turns 2D distance fields into bevelled solids; lathe, tube and prism helpers |
| `js/rim.js` | Rim designs, face, barrel, hub and hardware |
| `js/tire.js` | Tread library, tire profile, sidewall textures |
| `js/brakes.js` | Rotors, calipers, pads, hub carrier |
| `js/materials.js` | Finishes, lighting and shaders |
| `js/library.js` | Bridge to the material library |
| `js/matkit.js` | Copy of `kit/matkit.js` from material-manager; update it there |
| `js/presets.js` | Starting builds |
| `js/app.js` | Scene, controls and export |

To add a rim design, add an entry to `STYLES` in `js/rim.js` and its id to a group in `FAMILY`.
