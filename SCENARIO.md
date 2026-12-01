# Scenario format

A scenario is a JSON file: `{ "viewport": {"width":1600,"height":900}, "typing": {"cps":13}, "steps": [ ... ] }`.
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
