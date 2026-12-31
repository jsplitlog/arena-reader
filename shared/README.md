# Shared

What every version of ✶✶ Reader has to agree on.

| File | What it settles |
|---|---|
| `tokens.json` | Colors, spacing and corner radius |
| `words.json` | Names for sources, sorts and types, words for muting, and feed messages |
| `feed-cases.json` | Example inputs and the right answers: what to ask Are.na for, what a mute hides, which channel a block shows |
| `api-notes.md` | How Are.na's API behaves |

`sh scripts/check.sh` compares the web app with the first three. Change the file and the app together.
