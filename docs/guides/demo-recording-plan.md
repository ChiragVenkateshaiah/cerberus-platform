# Recording plan: Cerberus console, Milestone 1 backup video

Status: written 2026-12-23. Not recorded yet. The owner records it after the rehearsals in `docs/guides/demo-script.md`.

The recording is the backup for the live demo. If a live step fails, the presenter switches to the matching scene clip.
The script is in `docs/guides/demo-script.md`. Scene numbers here match the script.

## Tools

- Screen recorder: OBS. It is installed. It records both screens (the browser and the terminal).
- Trims, captions and title cards: ffmpeg. It is installed (owner statement, not checked in this plan).
- asciinema: not used. It is not installed.
- Format: MP4, 1920 by 1080 pixels, 30 frames per second.

## Shot list

One MP4 per scene. The durations match the scene times in the script (10:00 in total).

| File name | Scene | Duration | What it shows |
|---|---|---|---|
| demo-script-m1-01-intro-version.mp4 | 1 Setup and honesty | 0:30 | The server banner, the health line, the terminal version line and the web footer |
| demo-script-m1-02-open-incident.mp4 | 2 Open a recorded incident | 1:30 | Connect, the Sessions list, one session opened |
| demo-script-m1-03-ask-evidence.mp4 | 3 Ask a question, see tools and evidence | 2:00 | The scripted reply, the `@` session list, the tool blocks `runs ok` and `review ok` |
| demo-script-m1-04-compare.mp4 | 4 Compare two runs | 1:30 | The Compare dialog with two full ids |
| demo-script-m1-05-findings-mark.mp4 | 5 Findings and the owner mark | 1:30 | `/findings`, the mark dialog, `Owner mark: approved (record only)`, the two file modes |
| demo-script-m1-06-ask-first-policy.mp4 | 6 Ask first, then policy | 1:15 | `/status` answered No, then `/policy` |
| demo-script-m1-07-export-import-keys.mp4 | 7 Export, import, tabs and keys | 1:15 | `/export`, `/import`, the Commands dialog, the new tab |
| demo-script-m1-08-close-cost.mp4 | 8 Close: cost and meters | 0:30 | The cost line, the idle cost line and the server stop |
| 60s-cut.mp4 | Scenes 2, 3, 5 and 6, shortened | 1:00 | A 60-second cut with captions (see below) |

The 60-second cut takes 0:15 from scene 2, 0:20 from scene 3, 0:15 from scene 5 and 0:10 from scene 6 (1:00 in total). Those four scenes are 6:15 in full, so the cut is a re-edit of the clips, not a short run.
Use the start of each clip, then the key line of the scene.

## Masking rules

- Use a throwaway home folder for every take (`TMP_HOME`, from `mktemp -d`). Never record the real home folder.
- Paste the token off camera. Never run `make inv-token` on camera.
- Crop or blur the window title bar. It can show a user name or a path.
- Remove every 12-digit number from the frame. Check the terminal scrollback.
- Show full session ids only in the Compare dialog.
- Review every video at 2 times speed before you share it. Stop the review at any token, path or number.
- Export file names hold only the 8-hex session id. Do not show a full export file path.
- Crop the browser address bar. It shows the port.

## Captioned version (no voice)

The "Say" column of the script becomes one `.srt` caption file for each scene.
Each caption shows the Say text for the time of the scene.
Each scene gets a title card of 3 seconds. The captioned files have no audio (`-an`).

A caption file looks like this. The times are on the scene's own clock:

```
1
00:00:02,000 --> 00:00:08,000
This is Cerberus, a console that helps an engineer investigate a platform incident.
```

Burn the captions with ffmpeg. Run this for each scene, with the scene file name:

```
ffmpeg -i demo-script-m1-02-open-incident.mp4 -an -vf "subtitles=demo-script-m1-02-open-incident.srt:force_style='FontSize=28,Outline=2'" -c:v libx264 -crf 20 -pix_fmt yuv420p -r 30 demo-script-m1-02-open-incident-captioned.mp4
```

Make a title card for each scene (3 seconds, black, white text):

```
ffmpeg -f lavfi -i "color=c=black:s=1920x1080:r=30:d=3" -vf "drawtext=text='Scene 2\: Open a recorded incident':fontcolor=white:fontsize=56:x=(w-text_w)/2:y=(h-text_h)/2" -c:v libx264 -pix_fmt yuv420p title-02.mp4
```

Join a title card and a captioned scene. Write `list.txt` with two lines (`file 'title-02.mp4'` and `file 'demo-script-m1-02-open-incident-captioned.mp4'`), then run:

```
ffmpeg -f concat -safe 0 -i list.txt -c copy demo-script-m1-02-captioned-titled.mp4
```

Notes on these commands:

- Not verified. No ffmpeg command in this plan was run. Check the output at 2 times speed.
- The `subtitles` filter needs an ffmpeg build with libass. The `drawtext` filter needs freetype and a font. Test both on one scene first.
- The colon in the title text is escaped (`\:`). Keep the title text short.
- `-c copy` in the join needs the same codec and frame rate in both files. The commands above keep both.

## Where the files live

- The MP4 files and the captioned MP4 files are large. Keep them outside the repo: in the owner's own Drive, or in `~/Videos/cerberus-m1/` on the laptop.
- The repo holds only: this plan, the script, the `.srt` caption files and small PNG stills.
- Do not commit a video file to the repo.
- The PNG stills already in the repo are in `docs/guides/run-from-zero/` (the run-from-zero screenshots). Use them as stills for the post, after the masking check.

## LinkedIn

- The owner writes the post. This plan does not contain a draft.
- Keep one project per day. This is the owner's rule (the owner's note, not in the repo; not verified in the repo).
- Post the video only after the masking review in this plan is done.

## Done when (for the owner)

- [ ] Every scene file is recorded and reviewed at 2 times speed.
- [ ] The captioned version and the 60-second cut are made and checked.
- [ ] The masking review passed for every file.
- [ ] The rehearsal log in `docs/guides/demo-script.md` has at least one take.
