# KINGDOM: 3D brand film
56 s, 1080p, 24 fps. Storyboard and shot contract: `BRIEF.md`. Finished film: `KINGDOM.mp4`.

    npm install
    tools/preview.sh s05            # contact sheet of one shot
    node tools/render.cjs s05       # 1080p render to out/final/s05.mp4
    python audio/score.py && python audio/mix.py   # soundtrack (numpy, scipy)
    tools/assemble.sh               # join shots + soundtrack

`web/` is an unfinished real-time interactive version: interface and engine host exist, integration and testing were not completed.
