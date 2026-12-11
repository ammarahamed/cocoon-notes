# Cocoon Notes

AI meeting notes that sit beside your call instead of joining it, and dictation that types anywhere. Works in English, Sinhala, Tamil, Singlish (Sinhala mixed with English) and Tanglish (Tamil mixed with English), including people switching language mid-sentence.

Made by [Cocoon](https://mycocoon.life). Free and open source under the MIT licence.

## What it does

**Meeting notes, no bot**
- A slim panel sits at the edge of your screen. It hears your microphone ("Me") and the call's sound ("Them"), so nothing joins Zoom, Meet or Teams and nobody sees a recorder in the participant list.
- Live transcript with times, in each word's own script, or in Roman letters for Singlish and Tanglish.
- Type your own notes while you listen. Whatever you write steers the AI notes, Granola-style, and ⌘/Ctrl+Enter stamps the time.
- Screenshots: one click, a hotkey, or automatically when the shared screen changes. Pick which ones the AI reads; slides and numbers on screen end up in the notes.
- Ask questions mid-meeting ("what did Ruwani agree to?") with answers cited to the minute.
- The panel asks the system to leave it out of screen sharing and recordings. On newer Macs some apps can still capture it, so check once before an important call.
- Get a nudge when Zoom starts a call. Stop & write notes when you're done.

**Notes in your shape**
- Ten built-in templates: general meeting, client or sales call, team meeting or stand-up, one-to-one, job interview, lecture or class, project kick-off, formal minutes, brainstorm or workshop, customer discovery.
- Upload your own as a Word file, Markdown or text: the notes come out in exactly its headings, tables and checkboxes.
- Copy as rich text, save as Word (.docx) or Markdown, or edit in place.

**Dictation, Wispr Flow-style**
- Hold a key (Right Option on a Mac, Right Ctrl on Windows), talk, let go: clean text appears where your cursor is, in any app.
- Double-tap for hands-free; Esc cancels.
- Ums and false starts go, punctuation is fixed, self-corrections are applied ("Tuesday, no, Wednesday" → Wednesday).
- The style follows the app: a message for Slack and WhatsApp, an email for Mail and Outlook.
- Edit with your voice: select text, press ⌘/Ctrl+Shift+E and say "make it more polite" or "translate to Sinhala".
- Snippets ("my address => …") and a history of what you dictated.

**Your files, your models**
- Every meeting is a plain folder in Documents/Cocoon Notes: `transcript.md`, `notes.md`, `my-notes.md`, `meeting.json` and the screenshots. No account database, no lock-in.
- Choose what hears and what writes, separately.

| Hearing (speech to text) | Writing (notes, dictation clean-up, questions) |
|---|---|
| Cocoon Cloud: free with an email code; Gemini on Cocoon's servers | Cocoon Cloud: free with an email code |
| Gemini with your key: Gemini Transcribe 1 for English, Gemini 4 for Sinhala, Tamil and mixed speech | Claude with your key: Opus 5.5, Sonnet 5.5, Haiku 5.5 |
| ElevenLabs Scribe v3 with your key | Gemini with your key: Gemini 4 |
| OpenAI gpt-transcribe with your key | OpenAI with your key: GPT-6.2 |
| On this computer: Whisper large-v3-turbo, downloaded once, runs offline | On this computer: any Ollama model (Qwen 3.5, Gemma 4 and others), downloaded from inside the app |

Keys are encrypted with your Mac's keychain or your Windows account and only ever sent to the provider they belong to. With Claude Opus and Sonnet, the app turns on Anthropic's server-side fallbacks, so a busy model is retried on another instead of failing.

**A note on Gemini keys:** turn on billing for your key's project in Google AI Studio. On the free tier Google may use what you send to improve its models.

**Which model for Sinhala and Tamil?** Gemini, by a clear margin today, either through Cocoon Cloud or your own key. Gemini Transcribe 1 is used for English because Google's list of its languages doesn't include Sinhala or Tamil yet. Local Whisper is fine for English but rough on Sinhala and Tamil.

## Install

Download the latest build from [mycocoon.life/notes-app](https://mycocoon.life/notes-app) or from this repository's Releases.

**Mac.** Open the disk image and drag Cocoon Notes into Applications. The app isn't notarised by Apple yet, so macOS stops it the first time you open it: go to System Settings › Privacy & Security, scroll down and click Open Anyway. If macOS says the app is damaged, run this once in Terminal:

```bash
xattr -cr "/Applications/Cocoon Notes.app"
```

Then allow the microphone, Screen & System Audio Recording (to hear the call and take screenshots) and Accessibility (to type dictation for you) when asked, or under Settings › Permissions in the app.

**Windows.** Run the installer. If SmartScreen warns about an unknown publisher, choose More info › Run anyway.

## Build it yourself

You need Node.js 22 or later.

```bash
npm install
```

```bash
npm start
```

```bash
npm run dist:mac
```

```bash
npm run dist:win
```

`npm install` also copies the speech engine and the Space Grotesk font into `src/vendor`. `npm run check` checks the syntax of every file and the shared prompts and templates. Pushing a tag like `v1.0.1` builds the Mac and Windows apps on GitHub Actions and attaches them to a draft release.

### How it's put together

```
src/main/       Electron main process: windows, tray, hotkeys, model calls, meeting files
src/preload.cjs The bridge the windows use (they never see an API key)
src/renderer/   Home window, meeting panel, dictation pill, local speech engine
src/shared/     Prompts and templates, shared word for word with mycocoon.life/notetaker
build/          App and tray icons
```

## Privacy

- Audio is sent only to the hearing model you chose, in short clips, and isn't stored by Cocoon Cloud. With the local models nothing leaves your computer.
- Transcripts, notes and screenshots are files on your computer. Delete a meeting and its folder goes to the Trash.
- Tell people when you're taking notes. The panel has a one-click consent message you can paste into the meeting chat.

## Licence

MIT, see [LICENSE](LICENSE). The code is yours to use, change and share.

The Cocoon name, the "cocoon." wordmark and the Cocoon logo are trademarks of Cocoon and aren't covered by the MIT licence (see [TRADEMARKS.md](TRADEMARKS.md)). If you ship your own version, please give it your own name and icon.
