# Fairway to Hell

Golf after the apocalypse: voxel terrain you can deform, procedurally generated holes, zombies, powerups, and online stroke play / match play.

## Run it

```
npm install
npm run dev        # game + course library + multiplayer relay on http://localhost:5173 (also on your network)
npm run build && npm run server    # the same, from the built game, on port 8080
npm test           # multiplayer, server, network, golfer, creature, real-course and records tests (more in tools/*-test.mjs)
npm run test:records  # the records / leaderboard screens in a real browser, desktop and phone (needs `npm run dev`)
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

## Real courses and records

**Real courses** (title screen → Courses → *Real courses*): the Old Course at St Andrews, Augusta National, Pebble Beach and TPC Sawgrass, 18 holes each. They use the real par and (approximate) yardage of every hole, scaled to fit the game's terrain, with the layout (straight, dogleg, hook, sweeping, carry over water) and the hazards (water, bunkers, trees, wind) following the real hole as closely as the generator allows. They are fan recreations, not affiliated with the clubs. Every hole has a **fixed seed**, so everybody gets the same terrain; the editor's *Export code* carries the seeds, and *Edit* opens a real course in the course editor (which shows the course's leaderboard id).

**Records** (title screen → Records): finishing a round on a fixed course (a real, saved or shared course; never a random one) records your strokes, strokes on every hole, powerups used, points and play time. Each course has boards for fewest strokes, most points, fastest time and fewest powerups, plus the best score on each hole, on this device and online. A golfer appears once per board with their best round for that measure. Enter your name on the title screen, on the Records screen, or when you first finish a round.

A course's board is identified by a hash of everything that affects play (hole pars, lengths, layouts, bends, seeds, hazards, wind, creature density; not names), so changing a hole in the editor makes a new course with its own boards. The online boards are in `server/data/records.json` (`$DATA_DIR/records.json`); they run on trust (the server checks a round is plausible and rate-limits posting, but cannot prove it was played).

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