# KINGDOM: 3D brand film
56 s, 1080p, 24 fps. Storyboard and shot contract: `BRIEF.md`. Finished film: `KINGDOM.mp4` (16:9) and `KINGDOM-vertical.mp4` (9:16, framing in `engine/vertical.js`).

    npm install
    tools/preview.sh s05            # contact sheet of one shot
    node tools/render.cjs s05       # 1080p render to out/final/s05.mp4
    python audio/score.py && python audio/mix.py   # soundtrack (numpy, scipy)
    tools/assemble.sh               # join shots + soundtrack
    node tools/render.cjs s05 --v && tools/assemble.sh v    # vertical version

`web/` is the interactive version: the same film live in WebGL, pause any shot and look around. Build and serve: `node web/sync.cjs KINGDOM.mp4 && node web/serve.cjs 8080`. Checks: `node web/check.cjs`.
