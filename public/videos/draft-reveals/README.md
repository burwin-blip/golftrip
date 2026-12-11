# Draft night reveal videos

One video per player, named by the player's id (the end of their profile URL):

    public/videos/draft-reveals/ben-dowdell.mp4
    public/videos/draft-reveals/alan-lozer.mp4

When that player is picked, the Big Board plays the video full-screen after the
"THE PICK IS IN" countdown, then slams their card onto the roster. No file → the
normal reveal. The video plays in FULL, whatever its length, and the next pick's
clock (and the finale) waits for it. Safety ceiling: anything over 2 minutes is
cut at 2:00 so a wrong file can't hold the draft hostage.

Captain intros: `captain-<player-id>.mp4` (e.g. `captain-rupert-pedler.mp4`). When
the draft STARTs, the board runs "YOUR CAPTAINS", then each captain (whoever picks
first, first): an intro card → their intro video → their card slams onto the team.
Pick 1's 2:00 clock starts only after that. Intro videos also play in full (same
2-minute safety ceiling). No file → just the card beat. The
commissioner console has SKIP INTROS and REPLAY CAPTAIN INTROS (before pick 1).

- Format: MP4 (H.264 video + AAC audio), 720p, ideally under ~15 MB.
- Shrink one on a Mac:
  `ffmpeg -i in.mov -vf "scale=-2:720" -c:v libx264 -preset slow -crf 26 -c:a aac -b:a 128k -movflags +faststart out.mp4`
  (no ffmpeg? QuickTime Player → File → Export As → 720p).
- The build lists the videos and their length (scripts/scan-reveal-videos.mjs);
  a file it can't read is skipped with a warning, and that player gets the
  normal reveal.
