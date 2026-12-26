# ELLIOTT ARMY: 3D brand film
56 s, 1080p, 24 fps, for The Elliott Group. Storyboard and shot contract: `BRIEF.md`. Finished film: `ELLIOTT-ARMY.mp4` (16:9) and `ELLIOTT-ARMY-vertical.mp4` (9:16, framing in `engine/vertical.js`).

    npm install
    tools/preview.sh s05            # contact sheet of one shot (add --v for vertical)
    tools/final.sh s05 v:s05        # 1080p renders, both formats
    python audio/score.py && python audio/mix.py   # soundtrack (numpy, scipy)
    tools/assemble.sh && tools/assemble.sh v       # join shots + soundtrack
    python tools/verify.py ELLIOTT-ARMY.mp4        # length, sync, loudness, contact sheet

The ELLIOTT ARMY logo (a registered mark) and the lion mark belong to The Elliott Group. Get the company's approval before publishing the film as theirs.
