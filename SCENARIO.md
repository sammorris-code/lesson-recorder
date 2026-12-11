# Scenario format

A scenario is a JSON file: `{ "viewport": {"width":1600,"height":900}, "typing": {"cps":13, "follow":0.4}, "steps": [ ... ] }`.
Only the steps below exist. Pages must be on an allowed host (default `studio.code.org`).

| Step | Meaning |
|---|---|
| `{"login": true}` | Sign in with the server's demo account (do this first) |
| `{"goto": "https://studio.code.org/..."}` | Open a page (optional `"settle"` ms) |
| `{"waitFor": ".cm-content"}` or `{"waitFor": {"text":"..."}}` | Wait until visible (`"timeout"` s, max 180) |
| `{"wait": 2}` | Pause (seconds, max 120) |
| `{"click": "css"}` / `{"click": {"text":"main.py","exact":true}}` / `{"click": {"role":"button","name":"Finish"}}` | Move the cursor and click |
| `{"hover": target}` | Move the cursor to a target |
| `{"scroll": {"selector":"css","by":300}}` | Scroll (e.g. the instructions panel) |
| `{"press": "Enter"}` | Allowed keys: Enter, Escape, Tab, arrows, Control+End/Home, PageUp/Down |
| `{"saveEditor": "l1"}` / `{"restoreEditor": "l1"}` | Remember / put back the code in the editor (per level), so the demo account stays clean |
| `{"clearEditor": true}` | Empty the editor |
| `{"type": "code..."}` | Click the editor and type at human speed (`"into"` to pick another target) |
| `{"run": {"minWait":6,"timeout":180,"after":4}}` | Click Run, wait until it finishes, then linger `after` seconds. `"busy":"Stop"` if the button changes label while running |
| `{"action":"start"}` / `{"action":"stop"}` | Only keep the video between these markers |

Typical level: goto, waitFor editor, saveEditor, scroll instructions, wait, clearEditor, type, run, wait, restoreEditor.
Chain levels in one file by repeating that block, with a `goto` between levels.

## Added in v0.4
| Step | Meaning |
|---|---|
| `{"insertAt": {"find":"text","text":"...","where":"before"\|"after","all":true}}` | Move the cursor to a spot in the editor and type there (for editing existing code) |
| `{"setEditor": "full program text"}` | Instantly set the editor to a known starting program, so re-runs always start the same |
| `{"run": {"selector":"#uitest-codebridge-run", ...}}` | Waits for the button to be enabled before clicking, and again after the run |
| `{"press": "Control+A"}`, `Backspace`, `Delete` | Now allowed, for clearing a text box |
| `{"type": "...", "into": false, "mode": "keys"}` | Type into whatever is focused (e.g. a prediction box after clicking it) |

Code.org Python Lab notes: Run (`#uitest-codebridge-run`) is disabled until a predict-the-output answer (`#uitest-predict-response`) is filled in, and the Continue button is `#instructions-continue-button`. Choice levels use `a.uitest-bubble-choice`.


## Keeping typing off the bottom edge
`typing.follow` (0.15-0.9, default off): while typing, scroll the editor so the caret stays about that fraction of the way down (0.4 = upper-middle). The editor can't scroll past its last line, so the recorder adds invisible bottom padding for room; nothing is added to the file. Works in `keys` and `api` typing modes.

Optional `typing.followMax` (e.g. 0.7): let the caret drift down to that fraction before the editor re-centers it back to `follow`. With `"follow":0.4,"followMax":0.7` the code types down from 40% to 70%, then one smooth scroll puts it back at 40%. Without it the editor scrolls a little after every line.


## Optional clicks
Add `"optional": true` to a `click` step to skip it quietly when the target isn't visible within 3 s, e.g. `{"click":{"text":"Submit","exact":true},"optional":true}` on a level that was already submitted.
