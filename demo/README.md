# Demo video: the Cerberus console, narrated and subtitled

A practice video. It shows how to use the Cerberus Console, with a spoken voice and subtitles. The viewer
watches, listens, then practises each step with a "Now you try" pause. The model in the video is a
scripted fake. Its answers are not real.

## Safety statements

- The model is a scripted fake. Every answer comes from the fake model. No model is called.
- No AWS call is made. The server runs with the fake model only (never `--bedrock`, never `--live`).
- The server listens on loopback (127.0.0.1) only, on a free port, with a throwaway HOME. The real `~/.cerberus` is never used.
- The access token is typed into a password field by the driver. The driver stops if the token shows in the page text or on the terminal screen.
- Masking is enforced at render time (`demo/masking.py`). A run of 24 or more hex characters becomes `<session-id>`, and a 12-digit number becomes `<number>`. This applies to the terminal frames, the terminal text dumps and the web page text. The drivers and `assemble.py` and `check_outputs.py` stop the build if a leak is still there. In the web video the composer is covered while a session id is typed (see the known limits).
- Nothing from this folder is sent anywhere. The only network use is the one-time install of `piper-tts` and the one-time download of the voice model.

## What it needs

| Need | Version or source | Check |
|---|---|---|
| Python 3.12 | uv finds it | `uv python find 3.12` |
| Bun | 1.5.0 (CI pin), on PATH | `bun --version` |
| Node | any version that runs Playwright 1.66.1 | `node --version` |
| Chromium | the copy in `~/.cache/ms-playwright` (the repo's Playwright cache) | `ls ~/.cache/ms-playwright` |
| ffmpeg and ffprobe, with libass (`subtitles` filter) | system | `ffmpeg -filters \| grep subtitles` |
| tmux | system | `tmux -V` |
| A monospace TTF | DejaVu Sans Mono (`/usr/share/fonts/truetype/dejavu/`) | `fc-list \| grep Mono` |

## Pinned versions

- `demo/requirements-demo.txt` (hashes, made with `uv pip compile --generate-hashes`): `piper-tts==1.9.2` (GPL-3.0-or-later), `pillow==12.1.1`, and their dependencies (`onnxruntime==1.32.0`, `numpy==2.5.5`, and the rest in the file).
- Voice: `en_US-lessac-medium` from `rhasspy/piper-voices`, with the URLs and SHA-256 hashes in `demo/voice.lock.json`. The files live in `~/.cache/cerberus-demo/voices/`. Each run checks the hashes and refuses a mismatch.
- Playwright: `@playwright/test` 1.66.1 from `console/web/node_modules` (the repo's own package). No second install.
- Browser: the Chromium 1259 headless shell already in `~/.cache/ms-playwright` (found by `drive_web.py`).
- The server: `console/requirements-app.txt` (hashes), in `.venv-app`.

## How to run

From the repo root, with Bun on PATH:

```
export PATH="$HOME/.bun/bin:$PATH"
uv venv --python 3.12 .venv-demo && uv pip install --python .venv-demo/bin/python --require-hashes -r demo/requirements-demo.txt   # once
make demo-video          # the full video: 20 scenes, about 9 minutes (see the build note below)
make demo-video-slice    # a two-minute slice: scenes s00, s02, s03 and t11
```

`make demo-video` stops with a message when `.venv-demo` is missing. Create it with the command above.

Build note: the length of the last build is in `demo/out/build-manifest.json` (`total_seconds`). The practice pauses are 10 s each.

Scenes added on 2026-12-26: `t14` (templates), `t15` (the headless run `cerberus-run`, in a shell), `t16` (the context and cost meters), `t17` (paste and Alt+Enter) and `t18` (tabs). Each has a "Now you try" step. The terminal scene `t11` already shows `/export` and `/import` in the terminal. The web scene `s06` shows the web tabs and export.

The output is in `demo/out/`:

- `cerberus-console-demo.mp4`: H.264, AAC, 1280x720, 30 fps. The subtitles are burned in.
- `subtitles.srt` and `subtitles.vtt`: the same cues with the timings of the real audio.
- `practice-card.md`: a table for printing (scene, command, what it does, what you should see).
- `frames/`: PNG stills for the quality check. `work/`: the intermediate files (frames, page text dumps).

Each stage can run alone (run from the repo root):

| Stage | Command | What it does |
|---|---|---|
| tests | `python3 demo/test_scenes.py` | checks `scenes.json` against `commands.ts` and `keymap.ts` |
| voice | `.venv-demo/bin/python demo/tts.py [--only s02,t11]` | one WAV per step; downloads the voice once |
| web | `.venv-demo/bin/python demo/drive_web.py [--only ...]` | starts the server, records one video per web scene |
| terminal | `.venv-demo/bin/python demo/drive_terminal.py [--only ...]` | runs the terminal client in tmux, renders frames |
| assemble | `.venv-demo/bin/python demo/assemble.py [--only ...]` | builds the video, the subtitles and the mixed narration |
| card | `python3 demo/practice_card.py` | writes `practice-card.md` |
| checks | `python3 demo/check_outputs.py` | ffprobe, subtitle rules, 12-digit scan |

## How to change a scene

Edit `demo/scenes.json` only. It is the one source of truth.

- `say`: the narration. It is spoken and shown as the explanation subtitle (at most two lines of 42 characters).
- `command`: the card text, shown as `TYPE: <command>`. Use `null` for a step with nothing to type.
- `action`: what the driver does. Web: `none`, `open`, `connect`, `type` (optional `focus`), `press` (`key`, optional `then`), `click` (`role`, `name`), `wait_text`. Terminal: `none`, `keys` (`text`, optional `then` with tmux key names such as `Enter`, `C-l`, `M-Enter`), `wait_text`.
- `hold`: the minimum seconds of the step. A step lasts the longer of `hold` and the narration plus 0.4 s.
- The last step of every scene has `"practice": true`, `action: none` and a `check`. The check is what the viewer should see.
- `{session:N}` (web) and `{export_name}` (terminal) are filled by the driver at run time.

`python3 demo/test_scenes.py` fails when a scene names a slash command, a leader letter or a key that the code does not have. Run it after each change.

## How to change the voice

Change `voice` and the two `files` entries in `demo/voice.lock.json` (URL, SHA-256 and size). Then run `make demo-video`.
The new voice model must have the same sample rate in all files (`tts.py` refuses a mixed format).

## Licence and publishing (owner decision)

The video is for the owner's private practice. It is not published. Do not post it.

The voice model cards are copied from the model card files of `rhasspy/piper-voices`. The lines are quoted as written. The four voices were checked on 2026-12-26. The lessac card is the cached copy. The other three cards were downloaded for this table only. Their `.onnx` files were not downloaded.

| Voice | Card line: dataset (verbatim) | Card line: licence (verbatim) | Commercial use | Publication use |
|---|---|---|---|---|
| en_US-lessac-medium (current default, not changed) | `* URL: https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/` | `* License: https://www.cstr.ed.ac.uk/projects/blizzard/2013/lessac_blizzard2013/license.html` | unclear (the card names a licence page, not a licence) | unclear (the card names a licence page, not a licence) |
| en_US-ryan-medium | `* URL: https://www.kaggle.com/datasets/roholazandie/ryanspeech` | `* License: CC BY-NC-SA 4.0` | no (the licence name says NC, non-commercial) | unclear (the card does not say) |
| en_US-amy-medium | `* URL: https://github.com/MycroftAI/mimic3-voices` | `* License: See URL` | unclear (the card points to another page) | unclear (the card points to another page) |
| en_GB-alan-medium | `* URL: https://github.com/MycroftAI/mimic3-voices/blob/master/voices/en_UK/apope_low` | `* License: All rights reserved ("Copyright 2022 Mycroft AI, All Rights Reserved" in the voice's LICENSE file). **Not licensed for commercial use.**` | no (the card says so) | unclear (the card does not say) |

- The default voice is `en_US-lessac-medium`. This change does not change it. The owner decides the voice.
- The lessac card names the Blizzard 2013 Lessac data. Its licence page needs a registration (see `voice.lock.json`). Do not treat that as settled.
- `piper-tts` is GPL-3.0-or-later. It is a local tool. The video does not include its code.
- Do not commit the video, the audio or the voice model. `demo/out/` and `.venv-demo/` are in `.gitignore`.

## Known limits

- The voice is local neural text to speech. It is natural, but it is not a human voice.
- The Compare step (`s07`) must type two full session ids, because `/compare` takes full ids and no short form. The driver hides the message box from the step that types them until the Enter step closes the dialog (`"mask": "start"` and `"mask": "end"` in `scenes.json`). The video shows a grey area there, not the ids. The Compare dialog shows steps, not ids. `test_scenes.py` fails when a typed session id has no mask.
- The web driver checks the page text after each step and stops on a leak. The check is skipped only while a mask is open, because the composer is then covered on the video.
- The web video is scaled to 1024x576 inside the 1280x720 frame, so the page text is small.
- The timing of the web clip is set by the first frame of the page. A check on a few frames is needed after a big change.
- The practice checks in `scenes.json` describe what the owner expects. The driver does not check them.
- Not built: real model answers. The console shows the scripted fake answers only.
