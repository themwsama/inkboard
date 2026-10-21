# ImportDialog

Import video: a YouTube link, two options, and a live list of steps that tick off as they finish.

- Props: `url`, `running`, `failed` (shows a failed step with its reason and Retry), `agent`, `chat` (shows "Write notes onto lined sheets" only when chat is on).
- Steps (required wording): Fetching title and chapters · Getting transcript · Extracting keyframes (N min → M frames) · `<Agent>` is writing notes.
