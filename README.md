# Fairway to Hell

Golf after the apocalypse: voxel terrain you can deform, procedurally generated holes, zombies, powerups, and online stroke play / match play.

## Run it

```
npm install
npm run dev        # game + course library + multiplayer relay on http://localhost:5173 (also on your network)
npm run build && npm run server    # the same, from the built game, on port 8080
npm test           # multiplayer, server, network, golfer and creature tests (more in tools/*-test.mjs)
npm run test:mobile   # drives an emulated phone (touch input: game + course editor) in headless Edge/Chrome; needs `npm run dev` running
```

## Phones and tablets

The game plays on a touch screen (landscape; held upright it asks you to turn the phone and pauses). Drag the view left/right to aim and up/down to set
the distance; the big **SWING** button is the three clicks (start, lock power, strike); **BASH**, **✕ cancel**, ▲▼ distance, ⌖ auto-aim, ⏸ pause, 🔊 and
⛶ full screen are buttons; tap a club, a shot shape or a powerup to use it. Phones default to the Performance graphics preset (change it on the title screen).
Add the page to the home screen for a full-screen app (iPhones cannot fullscreen a web page any other way). The course editor works on a phone too: tabs for Holes / Map / Settings (the map stays beside them when held sideways), a toolbar that scrolls sideways with Close, Save, Play and Test first, and the hole-list buttons pinned above the list.
The touch code is `src/touch.js`, the layout rules are at the end of the stylesheet in `index.html` (they only apply with the `touch` / `compact` body classes).

Friends on your network open `http://<your-ip>:5173` (or `:8080`). For a quick play over the internet from your own PC, use a tunnel
(`cloudflared tunnel --url http://localhost:8080`) and send them that address.

## Publishing it on the internet

The game needs one small Node process (it serves the built game, the course library and the multiplayer relay on a single port), so use a host that
runs Node or Docker, not a static-files-only host such as GitHub Pages or Netlify. HTTPS is picked up automatically (the game then uses `wss://`).

- **Any Node host** (Render, Railway, Fly.io, a VPS): build command `npm install && npm run build`, start command `npm run server`. The host's `PORT` is read automatically.
- **Docker**: `docker build -t fairway-to-hell .` then `docker run -p 8080:8080 -v fth-data:/data fairway-to-hell`.
- **Saved courses** live in `$DATA_DIR/courses.json` (default `server/data/`). Hosts that wipe the disk on restart need a persistent disk/volume mounted
  there and `DATA_DIR` pointed at it, otherwise shared courses disappear (rooms and scores are in memory anyway).
- `/api/health` answers with the number of rooms and courses (use it as the health check).

## Multiplayer

Title screen → **Multiplayer**. One player creates a room (stroke play or match play, 9 or 18 holes, creatures on/off), the others join with the 4-letter
code or the invite link. Everyone plays the same generated course (courses are deterministic, whatever voxel quality each player runs).
Match play shows your rival's golfer in a side-view window (`V` cycles the angle, `Tab` switches rival in stroke play).

Courses are shared three ways: **Share online** in the editor / **Courses** library (stored in `server/data/courses.json`), a self-contained
`?course=` link, or the plain `FTH1:` course code.

## Characters (Blender)

The golfer, his clubs, his golf bag and every creature are sculpted, rigged and animated in Blender and exported as GLB:

```
npm run models     # runs blender/golfer.py and blender/enemies.py headless (needs Blender; set BLENDER=... if it is not found)
```

Shapes are signed-distance sculpts (spheres, capsules, rounded boxes, smooth unions: `blender/sculpt.py`) sampled on a fine voxel grid, so the
same model exists at three levels of detail: LOD 0 (1.45 cm voxels, ~80k vertices for the golfer or a zombie), LOD 1 (2.4-2.6 cm) and LOD 2 (4-5 cm).
The golfer is drawn at LOD 0 (LOD 1 on the Performance preset); creatures are swapped by distance to the camera (under 10 m / under 26 m / beyond),
and the frame-rate governor pushes them coarser when the frame rate drops.

Sources: `blender/voxlib.py` (rigging, animation and export helpers), `blender/sculpt.py`, `blender/golfer.py`, `blender/enemies.py`; the `.blend` files land in
`blender/src`, the game's assets in `public/models`. Voxel colours are palette slots, so outfits, skin tones and zombie variants are applied at runtime
(`src/looks.js`, `src/undead.js`). `tools/browser.mjs` drives a headless Edge/Chrome for screenshots (add `?q=low` there: software GL mangles the bloom pass).