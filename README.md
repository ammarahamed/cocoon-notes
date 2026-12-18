# Cocoon Notes

AI meeting notes that sit beside your call instead of joining it, and dictation that types anywhere. Works in 35 languages: English, Sinhala, Tamil, Singlish (Sinhala mixed with English) and Tanglish (Tamil mixed with English), including people switching language mid-sentence, plus Hindi, Urdu, Bengali, Arabic, Chinese, Japanese, Spanish, French and 24 more, each fine mixed with English. Or let it detect the language.

Built by [Cocoon](https://mycocoon.life). Free and open for all, under the Apache License 2.0.

## What it does

**Meeting notes, no bot**
- A slim panel sits at the edge of your screen. It hears your microphone ("Me") and the call's sound ("Them"), so nothing joins Zoom, Meet or Teams and nobody sees a recorder in the participant list.
- Live words: with Cocoon Cloud or your own ElevenLabs key, words appear as people speak and settle into timed lines when they pause. In Sinhala and the Sri Lankan mix, Cocoon Cloud hears each line again more carefully a few seconds later. Each word in its own script, or in Roman letters for Singlish and Tanglish.
- Heard in the wrong language? Click a line's time (or the small language tag beside a new line) and pick another: that line's own audio is heard again in that language. Tick "And every line after this one" to hear the rest of the meeting again from there, or "Also for the rest of the meeting" to switch the meeting too.
- Something missed altogether? While a meeting's sound is kept, its page looks for moments where someone spoke but no line was written (on this computer, nothing sent), and lists them. **Hear them** sends just those moments to the hearing model; what comes back goes into the transcript at its time, marked "found later", under the speaker nearest to it. Speaker echo already in a line isn't added twice, nor are noise or phantom words like "Thank you.".
- Recording is your choice, with two switches in Settings › Meetings:
  - **Keep the sound after the meeting** (on by default): the sound is kept, locked, then deleted. Meanwhile the meeting's page can hear it again from any line in another language and rewrite the notes, or save a copy. Off: the sound is held only while it's turned into words, and only the last 20 seconds of a new line can be heard again.
    - **Delete the sound: 5 minutes after the meeting** (the default), with a key that exists only in the app's memory.
    - **Delete the sound: when I've finished checking it**, a sandbox for checking the transcript: the meeting shows "To check" in the list, and its page keeps a **Done checking** button. Press it once the transcript is right, changed or not, and the sound is deleted then. Unchecked, it goes 24 hours after the meeting. So it lasts through quitting the app, its key is sealed with your Mac's keychain (or Windows' key store); if that won't open it again, the sound is deleted.
  - **Save a recording** (off by default): when the meeting ends a WAV of it (about 115 MB an hour) is saved in the meeting's folder and plays on the meeting's page.
- The consent messages, spoken and for the chat, say which one is on. If someone minds the recording, **Notes only, no recording** on the consent card deletes the sound kept so far and keeps no more, while the notes go on.
- The meeting being recorded shows at the top of Meetings with its running time; click it to bring the panel forward.
- Type your own notes while you listen. Whatever you write steers the AI notes, and ⌘/Ctrl+Enter stamps the time.
- Screenshots: one click, a hotkey, or automatically when the shared screen changes. Pick which ones the AI reads; slides and numbers on screen end up in the notes.
- Privacy mode (on by default): the panel, the pill and the dictation bar ask the system to leave them out of screen shares, recordings and screenshots, even of the whole screen, so only you see your notes and insights. Switch it with the eye at the top of the panel or in Settings › Meetings. Off, they show like any other window. Either way the app's own screenshots of the call leave them out. On newer Macs some apps can still capture a protected window, and a camera pointed at the screen sees everything, so check once before an important call.
- See-through in privacy mode: while privacy mode is on, the panel fades so the call behind it shows through, and turns solid when you point at it or type in it. Pick how much (or Off) in Settings › Meetings.
- Transcript or Just record: a switch at the top of the panel. Just record shows only that it's recording (and how many lines it has heard), with your notes pad; no lines, speaker questions or insight cards while you talk, so there's nothing to keep checking. It keeps hearing and naming voices behind the scenes, and the transcript, notes and insights appear when you stop. Switch any time, or pick the default in Settings › Meetings.
- Get a nudge when Zoom starts a call. Stop & write notes when you're done.
- Consent at the start: when notes start, a card asks you to tell everyone, with the words ready to paste into the chat. Or let it say "Cocoon Notes is taking notes of this meeting" out loud through your speakers at the next pause (Settings › Meetings › Consent at the start: Remind me, Say it for me or Off; the words can be changed). It then listens for a minute in English, Sinhala and Tamil. If someone says no, it asks whether to stop and move the meeting to the Trash or keep going. What happened is kept with the meeting and shown on its page. On headphones only you hear the spoken version, so tell people yourself.
- Connect your Google or Outlook calendar with its private iCal link (Settings › Calendar). The Meetings page shows what's coming up; starting notes from a meeting brings its title, the people invited and the agenda from the invite, and a nudge appears when it begins. **Join** opens the call link and starts notes together.

**Live insights, beside the call**
- The panel's Insights tab works like the producer beside a commentator. About every half minute of talk it shows a card: the topic, two or three things you could say, numbers and facts that were said in the meeting (with the minute), suggested searches, and what your past meetings, people and Map say about it. Older cards fold to their topic.
- When someone asks you a question ("Ammar, what do you think?"), a card drafts what you could say from this meeting and your past ones, with the meetings it used. **Research it on the web** checks the question online and answers in a few lines with sources and the searches it ran.
- Click a suggested search to look it up, or click a past meeting to open it on the moment. Turn on Web in the tab to search once for each new topic without asking.
- Type any question in the bar: it answers from this meeting and your past ones, then offers the web. The quick questions ("What did I miss?", "Action items so far"…) still answer from this meeting alone.
- It uses the writing model, or another one picked in Settings › Live insights. The live cards use the quick model of that family (Haiku, Flash Lite, Luna) unless you turn it off; drafted replies use the full model.
- **Search the web with** (Settings › Live insights) picks what answers Research it:
  - **Automatic** (the default): your Exa, Tavily or Firecrawl key if you added one; otherwise Cocoon Cloud's own fast search, or the model's own web search (Claude, Gemini, OpenAI, OpenRouter).
  - **Exa, Tavily or Firecrawl** with your own key (Settings › Your own API keys). The search finds the pages in about a second, then the insights model writes the answer from them alone, citing each one by number. This is the fastest way, and it works with any model, a model on this computer included.
  - **The model's own web search**: thorough, but often 5 to 15 seconds.
  - **DuckDuckGo**: free, no key. Only short facts and definitions, so it says so when it has nothing and points you to a search key.
- Tell it your name in Settings so it notices questions asked of you. Switch it off in the tab or in Settings; questions still work.

**A pill at the edge of the screen**
- Press – in the panel and the meeting shrinks to a small pill: a logo and live sound bars. The panel keeps listening and transcribing while it is hidden.
- Hover over the pill and it opens into a card with the time, the last few lines and buttons to pause, stop or open the notes.
- When a new voice is heard, the pill pops open by itself and asks who it is, with the names from the meeting's people list. When a voice is named automatically, it says who and why, with Undo.
- Click the pill to bring the full panel back. Drag it up or down to move it; it stays on the panel's side of the screen.
- It can start minimised, hide the transcript lines from anyone near your screen, and skip either pop-up.

**Who said what, on a call or around one laptop**
- Each voice gets a fingerprint on the device, so the transcript tells people apart: everyone on the other side of a call, or everyone sitting around one microphone in a meeting room ("In the room" mode).
- When one stretch of audio holds two people, it is cut where the voice changes, so every line has one speaker.
- The people in the meeting, with their roles, and the agenda can be added before or during it: typed, pasted from an invite, or read from a Word, text, CSV or calendar (.ics) file.
- Voices get names the way a person in the room would work them out:
  - tap a speaker and pick who it is; every line in that voice changes, earlier ones too;
  - type "Alex: it was raining today" in your notes, and the voice that said it becomes Alex;
  - from the conversation: "I'm Alex"; "Priyangani, can you explain that?" followed by the next voice to answer; "Thanks, Ruwani" right after someone spoke;
  - about once a minute the writing model reads the conversation with the people list and agenda, and names voices it is sure of, saying why.
- A quick "yes", a laugh or two people talking at once joins the person it sounds like instead of becoming a new speaker. A voice that sounds like nobody in the meeting stays apart, so a real newcomer isn't folded into someone else.
- Names you set are never changed by the app. Names given automatically show their reason and can be undone with one tap.
- The notes credit decisions and action items to people by name.
- Optionally, named voices can be remembered between meetings. This is off by default.

**Who spoke, what about, and what each person brought**
- Every meeting gets an Insights tab: talk time, turns and questions for each voice, a balance score, and how engaged each person was. These are counted on the device from the transcript.
- The writing model also reads the meeting for its topics (with times and who raised them), what each person put forward, the decisions, the open questions and the tone. It can be switched off in Settings › Meeting insights.
- The Meetings page shows your week: meetings and minutes, a streak, the people you meet most and the last 14 days.
- Pin a meeting to keep it at the top of Pinned. Drafts lists the meetings that don't have notes yet.

**People**
- Everyone you meet gets a page: role, company, other spellings of their name, emails, phone numbers and LinkedIn, X, Instagram, Facebook, GitHub or a website, plus tags and your own notes.
- After each meeting the app keeps a short note on how each person works, built only from what they said and did in meetings and only about work, and a list of facts (what they own, what they're working on). Edit or delete either; switch it off in Settings.
- What's known about the people in a meeting helps the next meeting's notes and speaker names. Contact details are never sent to a model.
- People is a table you can search and sort, with a card for whoever you pick. **Companies** groups everyone by company (the AI suggests companies from what was said), **My company** marks your own so your colleagues come first, and **Review speakers** lists voices that still need a name.
- Two people with the same name stay two people. Say which one spoke, move a meeting to the right person, or join two entries that turn out to be one.

**Find anything**
- One search bar on Meetings and on the Map finds people, companies, meetings, decisions, updates, next steps, open questions, topics, your own notes and any word or "exact phrase" anyone said, as you type.
- Results come grouped, with the words marked. Open one and the meeting opens on the right tab with the line in view: a quote jumps to the minute it was said.
- Ask a question in plain words ("what happened with the venue?", "who is sponsoring?") and press Enter. The answer comes from your meetings, with numbered sources: each number opens the meeting, the moment and who said it.
- Every result and answer can show its trace on the Map: the meetings, people and topics it rests on light up, linked, and the rest fades.
- Searching never leaves the computer and stays quick with hundreds of meetings. Only asking a question uses the writing model (see Privacy).

**Download your meetings**
- One meeting: ⤓ Download on the meeting gives a PDF (notes, people, topics, talk time, ready to share or print), a Word file, Markdown, or the whole meeting folder as a zip. Add the transcript at the end if you want it.
- All of them: Download all on Meetings makes one zip of every meeting folder as it is on disk, with a READ ME. Unzip it into your Cocoon Notes folder to put meetings back, so it doubles as a backup.
- Recordings and audio stay out unless you tick them in, so a backup stays small.
- Lock a zip with a password (AES-256). Cocoon Notes never keeps the password. Locked zips open with 7-Zip on Windows, or Keka or The Unarchiver on a Mac; the built-in unzip can't open them.

**A map of your meetings**
- The Map shows how meetings, people and topics connect, Obsidian-style: drag, zoom, search, filter, and click anything for what it links to.
- Find works on the Map too: typing lights up where things sit, Enter goes there, and a question draws its answer's trace on the map.
- Each meeting also has its own mind map: the topics, who raised them, what each person said and what was decided.

**Saved where you keep things**
- Each meeting can also be saved as a Markdown note to up to 5 places: an Obsidian vault, Google Drive, iCloud Drive, Dropbox, OneDrive, any folder, or a webhook (https only) for Zapier, Make or n8n.
- Drive, iCloud, Dropbox and OneDrive work through their desktop apps' folders, so nothing passes through Cocoon. The app finds them, and your Obsidian vaults, for you.
- Notes carry front matter, the summary, who spoke, the topics and, if you like, the transcript, screenshots and a page for each person and topic linked with `[[wiki links]]`, so Obsidian's graph lights up.

**AI agents can read your meetings (MCP)**
- Settings › AI agents turns on a small read-only MCP server, so Claude Code, Claude Desktop, Cursor, Dots and other MCP apps can list, search and read your meetings, notes and people.
- One command adds it to Claude Code; a JSON block covers the others. It runs on your computer, needs no Node install, and is off until you turn it on. Contact details are left out unless you also switch them on.

**Sketches and photos**
- A sketch pad in every meeting: pen, marker, highlighter, arrows, boxes and text in six colours. On a touch screen or pen tablet, a hand resting on the glass is ignored.
- Colours mean something to the notes: red is important, green a decision, orange a question. Arrows are written as A → B and anything highlighted comes out in bold. Change the meanings with **Change** under the sketch pad.
- Add photos of a whiteboard, a page of notes or a building plan: the AI reads the words, labels and measurements. Location and camera details are removed when a photo is added.
- Draw on any photo or screenshot, for example to circle a room on a plan or mark up a slide.
- Every picture has a **Use in notes** switch. Edit what the AI read, or have it read the picture again. Add pictures during the call from the panel or afterwards from the meeting: paste, drop a file or press Photo.

**Bring in a recording**
- Import an MP3, WAV, M4A, MP4, MOV or other recording up to 2 GB: drop it on the Meetings page or use **Import recording**.
- It finds each voice and asks who they might be, then transcribes speaker by speaker and writes the notes. The file's name, size and date stay with the meeting, and a copy of the recording is kept in the meeting's folder unless you untick "Keep a copy of the file".

**When the internet drops**
- Download an offline hearing model once (the app suggests one that fits your computer) and it becomes your backup: if the Wi-Fi or mobile data drops, or Cocoon Cloud can't answer, it keeps transcribing on this computer. Lines it heard say "heard offline", and they're heard again by your usual model once the connection is back. Settings live in Models › Backup when the internet drops.
- No offline model? Lines that can't get through wait, saying "No connection", and are heard from the meeting's kept sound once you're back (tried every 30 seconds, and once more when you stop). With Keep the sound turned off, up to 45 minutes of their sound waits in memory instead.

**Keeping up to date**
- Once a day the app asks mycocoon.life whether a newer version is out, sending only its own version number. When there is one, a note appears in the sidebar with **Download** and **Later**, and your computer shows one notification.
- Check any time from **Check for Updates…** in the app menu (Mac), the menu bar or tray icon, or Settings › Updates. Nothing installs by itself. Turn the daily check off in Settings › Updates.

**Wellbeing**
- Optional water reminders while you're at the computer (click one when you've had a glass and the Meetings page counts them), and a nudge to stand up and stretch after a long run of meetings. Both off by default; water can be held during meetings.

**Notes in your shape**
- Ten built-in templates: general meeting, client or sales call, team meeting or stand-up, one-to-one, job interview, lecture or class, project kick-off, formal minutes, brainstorm or workshop, customer discovery.
- Upload your own as a Word file, Markdown or text: the notes come out in exactly its headings, tables and checkboxes.
- Copy as rich text, save as Word (.docx) or Markdown, or edit in place.

**Your look**
- Settings › Appearance: light, dark or match the computer; nine colours or any colour; five fonts, all with Sinhala and Tamil; three text sizes.
- Put your own name and logo at the top of the app, so a team can roll it out under its own brand.
- Settings › Minimised pill: show the Cocoon logo, your logo or just the sound bars; a dark, light or own-colour pill; three sizes.

**Dictation in any app**
- Hold a key (Right Option on a Mac, Right Ctrl on Windows, or any key you choose), talk, let go: clean text appears where your cursor is, in any app.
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
| Cocoon Cloud, by request: ask in Settings and Cocoon emails a code once approved; live words, plus Gemini for a careful second hearing of Sinhala and mixed lines | Cocoon Cloud, by request |
| Gemini with your key: Gemini Transcribe 1 for English, Gemini 4 for Sinhala, Tamil and mixed speech | Claude with your key: Opus 5.5, Sonnet 5.5, Haiku 5.5 |
| ElevenLabs Scribe v3 with your key, with live words | Gemini with your key: Gemini 4 |
| OpenAI gpt-transcribe with your key | OpenAI with your key: GPT-6.2 |
| Any OpenAI-compatible speech service (Groq, your company's server…): web address, model, key | OpenRouter with your key: hundreds of models, picked from its live list with prices and whether each reads pictures |
| | Any OpenAI-compatible service (Together, Groq, Mistral, Azure, your own server): web address, model, key |
| Local, on-device: 11 offline speech models (Whisper, Moonshine and Tamil-trained Whisper), downloaded once inside the app, plus open speech models you add from Hugging Face | Local, on-device: 25 open models through Ollama, chosen for meeting notes, plus any other Ollama model by name or open-weight GGUF model from Hugging Face |

Keys are encrypted with the macOS keychain or the Windows user account, and are only ever sent to the provider they belong to. A key for your own OpenAI-compatible service is only sent over https (plain http is allowed for a server on the same computer). With Claude Opus and Sonnet, the app turns on Anthropic's server-side fallbacks, so a busy model is retried on another instead of failing.

**A note on Gemini keys:** turn on billing for your key's project in Google AI Studio. On the free tier Google may use what you send to improve its models.

**Which model for Sinhala and Tamil?** Gemini, by a clear margin today, through Cocoon Cloud or a personal key. Gemini Transcribe 1 handles English, because Google's list of its languages doesn't include Sinhala or Tamil yet. Local Whisper is fine for English; for offline Tamil, the Tamil-trained Whisper models in the library do better. No offline model handles Sinhala well yet.

## Local model library

Cocoon Notes includes a built-in library of local models, under **Models › Local model library**. Each entry says what the model is good for and who it suits. The app reads the device's memory and free disk space, rates every model *Runs well*, *Tight* or *Too big* for that machine, and suggests a pairing. Hearing models run inside the app, on the GPU where one is available. Writing models run through [Ollama](https://ollama.com/download), a free model runner, and any other Ollama model can be added by name.

**Recommended pairings by memory**

| Memory | Hearing | Writing |
|---|---|---|
| 8 GB | Whisper Small (Moonshine Base for dictation) | Qwen 3.5 4B |
| 16 GB | Whisper Large v3 Turbo | Qwen 3.5 9B, or Gemma 4 12B for the most polished writing |
| 24 GB | Whisper Large v3 Turbo | gpt-oss 20B |
| 32 GB | Whisper Large v3 Turbo | Qwen 3.5 27B |
| 48 GB or more | Whisper Large v3 Turbo | Qwen 3.5 35B |
| 96 GB or more | Whisper Large v3 Turbo | gpt-oss 120B |

No offline model transcribes Sinhala, or Sinhala mixed with English, reliably yet. For those meetings, hearing should use Cocoon Cloud or Gemini; writing can still run locally, so the notes themselves never leave the device.

### Hearing models (speech to text)

| Model | Download | Languages | Good for | Suits |
|---|---|---|---|---|
| Whisper Large v3 Turbo | 1.6 GB | 99 languages | The most accurate offline hearing: English and Tamil, plus 97 other languages. Handles accents and people talking fast. Weak on Sinhala, like every offline model today. | Most people with a recent Mac (M1 or newer) or a PC with a graphics card. |
| Lite Whisper Turbo | 1 GB | English | A trimmed Turbo: about a third smaller and quicker, with nearly the same English accuracy. Its makers tested it on English; use full Turbo for Tamil. | English meetings on a laptop that finds Turbo slow. |
| Whisper Small | 410 MB | 99 languages | A good balance of speed and accuracy in many languages. | Older laptops, or anyone short on disk space. |
| Whisper Small (English) | 410 MB | English | English only, so it is noticeably more accurate in English than the same-size multilingual model. | English-only meetings on an 8 GB laptop. |
| Whisper Base | 170 MB | 99 languages | Small and quick. Fine for clear speech in a quiet room. | Very old computers. Expect mistakes on names and accents. |
| Whisper Base (English) | 170 MB | English | Quick English dictation with low memory use. | Dictating short English notes on an old laptop. |
| Whisper Tiny | 100 MB | 99 languages | The smallest Whisper. Useful for trying offline hearing before a bigger download. | Testing only; too rough for real meetings. |
| Moonshine Base | 160 MB | English | Built for live dictation: very fast on short phrases, even without a graphics chip. Best on short clips; pick Whisper for long meetings. | Hold-to-talk dictation in English on any computer. |
| Moonshine Tiny | 80 MB | English | The fastest option. English dictation on almost any machine. Best on short clips. | Old or low-power laptops where every second counts. |
| Whisper Tamil Medium | 1.1 GB | Tamil | Whisper retrained on Tamil speech. Clearly better than standard Whisper for pure Tamil. Tamil only: English words may come out in Tamil script, so Tanglish can read oddly. Use Gemini for mixed speech. | Tamil meetings that must stay offline. |
| Whisper Tamil Small | 590 MB | Tamil | The lighter Tamil-trained Whisper. Tamil only. | Tamil meetings on an 8 GB laptop. |

### Writing models (notes, clean-up, questions)

| Model | Ollama name | Download | Memory | Screenshots | Good for | Suits |
|---|---|---|---|---|---|---|
| Qwen 3.5 4B (Alibaba) | `qwen3.5:4b` | 3.3 GB | 8 GB+ | Yes | The best meeting notes you can get on an 8 GB computer. | 8 GB Macs and everyday laptops. |
| Gemma 4 E2B (Google) | `gemma4:e2b` | 4.6 GB | 8 GB+ | Yes | Google’s small model. Follows your template closely. | 8 GB machines, when Qwen’s style isn’t to your taste. |
| Ministral 3 3B (Mistral) | `ministral-3:3b` | 3 GB | 8 GB+ | Yes | Small but reads very long transcripts (256K), so whole-day workshops fit. | Long sessions on a small machine. |
| Qwen 3.5 2B (Alibaba) | `qwen3.5:2b` | 2.7 GB | 8 GB+ | Yes | Quick tidy-ups and short English calls. | Older 8 GB laptops that struggle with 4B. |
| Granite 4.2 3B (IBM) | `granite4.2:3b` | 2.2 GB | 8 GB+ | No | Plain, businesslike summaries. Made for company use; Apache 2.0 licence. | Teams that need a model their IT department already trusts. |
| Nemotron 3 Nano 4B (NVIDIA) | `nemotron-3-nano:4b` | 2.8 GB | 8 GB+ | No | Small, quick and good with long transcripts. Runs best on NVIDIA graphics cards. | Windows PCs with an NVIDIA card. |
| Llama 3.2 3B (Meta) | `llama3.2:3b` | 2 GB | 8 GB+ | No | An older, very steady English writer. | English-only meetings on old hardware. Qwen 3.5 4B usually writes better. |
| Qwen 3.5 0.8B (Alibaba) | `qwen3.5:0.8b` | 1 GB | 4 GB+ | Yes | Dictation clean-up only. Too small to write good meeting notes. | Very old machines where nothing else fits. |
| Qwen 3.5 9B (Alibaba) | `qwen3.5:9b` | 6.6 GB | 16 GB+ | Yes | Our default. The best all-rounder at 16 GB: clear notes, and good with mixed languages. | Most people with a 16 GB Mac or PC. |
| Gemma 4 12B (Google) | `gemma4:12b` | 7.7 GB | 16 GB+ | Yes | The strongest writer that fits in 16 GB, and the best at matching a custom template exactly. | People who care most about polished writing. |
| Gemma 4 E4B (Google) | `gemma4:e4b` | 6.6 GB | 16 GB+ | Yes | Quick and light for its quality. | 16 GB machines that also run heavy apps during calls. |
| Ministral 3 8B (Mistral) | `ministral-3:8b` | 6 GB | 16 GB+ | Yes | Tidy, well-structured notes and a very long memory (256K). Strong in European languages. | Long meetings and multi-hour workshops. |
| LFM 2.5 8B (Liquid AI) | `lfm2.5` | 5.2 GB | 16 GB+ | No | The fastest model at this size: notes in seconds. Less polished writing. | People who want speed over polish. |
| Ministral 3 14B (Mistral) | `ministral-3:14b` | 9.1 GB | 24 GB+ | Yes | A step up in reasoning from the 8B, with the same long memory. | 24 GB machines, or 16 GB with nothing else open. |
| gpt-oss 20B (OpenAI) | `gpt-oss:20b` | 14 GB | 24 GB+ | No | Thinks before it writes, so it is the best at decisions, owners and deadlines. Text only. | 24 GB+ machines where action items matter most. |
| Qwen 3.5 27B (Alibaba) | `qwen3.5:27b` | 17 GB | 32 GB+ | Yes | Close to cloud quality. Our pick for mixed-language meetings when you must stay offline. | 32 GB Macs (M-series Pro or Max) and workstations. |
| Gemma 4 26B (Google) | `gemma4:26b` | 16 GB | 32 GB+ | Yes | Big-model quality at small-model speed: only 4B of it works on each word. | 32 GB machines that want quick answers in the panel. |
| Gemma 4 31B (Google) | `gemma4:31b` | 19 GB | 32 GB+ | Yes | Google’s best open model. Excellent writing and template-following. | 32 GB+ machines; slower than the 26B. |
| Qwen 3.6 27B (Alibaba) | `qwen3.6:27b` | 17 GB | 32 GB+ | Yes | The newest Qwen. Sharper reasoning; notes are similar to Qwen 3.5 27B. | People who also use it for other work in Ollama. |
| Muse Glimmer 30B (Meta) | `muse-glimmer` | 18 GB | 32 GB+ | Yes | Meta’s newest open model, built to run all day on one machine. Apache 2.0 licence. | 32 GB machines that keep a model loaded all day. |
| Inkling 2 Mini (Thinking Machines) | `inkling-2-mini` | 19 GB | 32 GB+ | Yes | Reads up to a million tokens at once: a full conference day fits in one go. | Very long recordings, such as all-day workshops. |
| Qwen 3.5 35B (Alibaba) | `qwen3.5:35b` | 22 GB | 48 GB+ | Yes | Fast for its size (3B active) with notes better than the 27B. | 48 GB+ machines. |
| gpt-oss 120B (OpenAI) | `gpt-oss:120b` | 65 GB | 96 GB+ | No | Near the best cloud models for reasoning, on your own machine. Text only. | Mac Studio or workstations with 96 GB+. |
| Qwen 3.5 122B (Alibaba) | `qwen3.5:122b` | 81 GB | 128 GB+ | Yes | The largest Qwen 3.5: the best offline quality for mixed-language meetings. | 128 GB machines. |
| Mistral Medium 3.5 (Mistral) | `mistral-medium-3.5` | 80 GB | 128 GB+ | Yes | Mistral’s flagship: careful instructions, reasoning and writing in one model. | 128 GB machines in privacy-first organisations. |

Download sizes as of December 2026. Memory figures are recommendations: macOS lets models use about two thirds of system memory, and the app checks the actual figure on each machine.

### Open models from Hugging Face

Both tabs of the library end with **Add an open model from Hugging Face**. Search by a word (a language, a model family) or paste a model's name or link, press **Check**, and the app says whether the model will run here, how big it is, its language and its licence before anything downloads.

- **Hearing.** Any speech-to-text model with an ONNX copy runs inside the app: Whisper and its fine-tunes (for example a Sinhala-trained Whisper), Lite Whisper, Moonshine, and wav2vec2-style models. The app picks the right files for your graphics chip or processor. A model trained on one language is told that language when meetings are set to the Sri Lankan mix or to any language. Search shows only models packaged for the app (tagged transformers.js on Hugging Face); a model without an ONNX copy is refused with a note saying why.
- **Writing.** Any GGUF model on Hugging Face downloads through Ollama (it becomes `hf.co/owner/model:Q4_K_M` in Ollama). Pick a size: Q4_K_M is the usual balance, smaller is faster, and sizes too big for the computer are marked. Chat or instruct models write the best notes.
- Added models are community models: Cocoon hasn't tested them, so try one on a short meeting first. Only public, ungated models can be added. Models that ask you to sign in and accept terms on Hugging Face are refused.

## Install

Download the latest build from [mycocoon.life/notes-app](https://mycocoon.life/notes-app) or from this repository's Releases.

**Mac.** Open the disk image and drag Cocoon Notes into Applications. The app isn't notarised by Apple yet, so macOS stops it the first time you open it: go to System Settings › Privacy & Security, scroll down and click Open Anyway. If macOS says the app is damaged, run this once in Terminal:

```bash
xattr -cr "/Applications/Cocoon Notes.app"
```

Then allow the microphone, Screen & System Audio Recording (to hear the call and take screenshots) and Accessibility (to type dictation for you) when asked, or under Settings › Permissions in the app.

Until the app is signed with a Developer ID, macOS keeps those switches for the old version after an update: they look on but don't work, and the panel says "Mic only". **Fix it for me** (in the panel, on the Meetings page or in Settings › Permissions) clears Cocoon Notes' own old switch and asks again, so you just turn it on.

The same goes for your saved keys and Cocoon Cloud code: the keychain trusts only the version that saved them. After an update they show as **Locked** (Settings, and a card on the Meetings page) rather than missing. Click **Reopen Cocoon Notes**, and when macOS asks whether Cocoon Notes may use "Cocoon Notes Safe Storage", type your Mac password and choose **Always Allow**. Or enter the key or code again.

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

`npm install` also copies the speech engine and the Space Grotesk font into `src/vendor`. `npm run check` checks the syntax of every file and the shared prompts and templates. `npm run test:speakers` replays a staged four-person meeting through the speaker tracker. Pushing a tag like `v1.0.1` builds the Mac and Windows apps on GitHub Actions and attaches them to a draft release.

### How it's put together

```
src/main/       Electron main process: windows, tray, hotkeys, model calls, meeting files,
                hf.js, which checks models added from Hugging Face, find.js, the search,
                and assist.js, the live insights (cards, draft answers, web research)
src/preload.cjs The bridge the windows use (they never see an API key)
src/renderer/   Home window, meeting panel, dictation pill, local speech engine
src/mcp/        The read-only MCP server for AI agents (copied to the app's data folder)
src/shared/     Prompts and templates, shared word for word with mycocoon.life/notetaker,
                and local-models.js, the model library and its guidance
build/          App and tray icons
```

## Privacy

- What happens to a meeting's sound is your choice (two switches in Settings › Meetings), and the consent messages say which:
  - **Both off**: it's held in memory only while it's turned into words, then dropped.
  - **Keep the sound after the meeting** (the default): it's written to the app's own data folder under a random name, locked (AES-256) with a key that exists only in the app's memory, and deleted 5 minutes after the meeting, when the app quits, and at the next start if a crash left anything (unreadable without the key). It's never sent anywhere new: hearing a line again goes to the same hearing model.
  - **…until I've finished checking it**: the same locked files, deleted when you press Done checking on the meeting's page, or 24 hours after the meeting. Only then is the key kept beside them, sealed by the computer's own keychain, so the sound gets through a quit; a crash's leftovers without a sealed key are still deleted at the next start.
  - **Save a recording**: as above, and a plain WAV is also saved in the meeting's folder, like your transcript and notes. Delete it like any file.
- **Save a copy** on a meeting's page, while its sound is kept, also keeps a WAV, only when you choose it.
- Audio goes only to the chosen hearing model and isn't stored by Cocoon Cloud. With live words, the app streams the meeting's sound to the live speech model while you record, over a connection opened with a token that works once; otherwise it sends short clips. With local models, nothing leaves the device.
- Transcripts, notes, screenshots, sketches and photos are stored as plain files on the device. Deleting a meeting or a picture moves it to the Trash.
- On a Mac, each meeting folder can be opened only by your user account (folders made before 1.1.4 are switched to that the next time the app opens). Windows already keeps your Documents to you.
- Downloads are made on the device and nothing is uploaded. A download holds the meeting folder only: never settings, API keys, the Cocoon Cloud code or voice prints, and never a file that a link inside the folder points to. Saved files, and the files that come out of a zip, are readable only by you. PDFs are drawn in a hidden window with scripts and network switched off. A locked zip uses AES-256 with the password you type, which is used once and not stored; pick a long one, since anyone with the file can keep guessing.
- Photos lose their location and camera details (EXIF) when they're added. Pictures go to the writing model only if "Use in notes" is on, shrunk to 1568 px; the saved copy stays full size.
- Inside the app, a meeting's folder serves only its pictures and recording to the windows; transcripts and notes are read through the app, never as web addresses.
- Voice fingerprints are made on the device and never uploaded. They are lists of numbers, not recordings, and are forgotten when the meeting ends unless Settings › Speakers › Remember voices is on. Remembered voices can be forgotten one by one or all at once. Only names, never fingerprints, are sent with the transcript.
- People pages, insights and notes on how people work stay on the device in plain files. Only names and what was said in the meeting go to the writing model, never emails, phone numbers or profiles.
- Saving to Drive, iCloud, Dropbox or OneDrive writes into their folder on your computer; their own apps sync it. Webhooks get the meeting only if you add one.
- The MCP server is read-only, only answers apps on this computer that start it, and is off by default. It refuses everything while switched off.
- Cocoon Cloud is by request. Cocoon approves each email by hand, and removing access stops that copy of the app using Cocoon Cloud at once. No Cocoon key is in this repository or in the app.
- Find searches on the device. Asking it a question sends only the passages that best match (at most 14, about 14,000 characters) to the writing model you chose: lines from meetings, notes, your notes on the Map, and for people only their name, role, company and facts. Emails, phone numbers and your notes on people never go.
- Live insights send the last few minutes of the transcript (at most about 7,000 characters), the meeting's title, agenda and people, and the topics and points already shown to the model for Live insights, about twice a minute while it's on and you're recording. Your past meetings are searched on the device; a draft answer sends at most 10 matching passages. Research it sends the question and a short piece of the conversation (at most 1,500 characters) to that model, which searches the web with it. The web search provider sees those search words, not your meetings. With Exa, Tavily, Firecrawl or DuckDuckGo, the app sends that service only the question and the topic's suggested search (a few words each); the pages it returns, the question and that short piece of the conversation then go to the insights model, which writes the answer.
- A calendar's private link is kept encrypted on the device (with the system keychain) and is never shown again or written to the log. The app reads the calendar straight from Google, Microsoft or whoever hosts it, over https, every 10 minutes; nothing about your calendar goes to Cocoon. Disconnect it in Settings › Calendar, and reset the link in your calendar's settings if it was ever shared.
- Adding a model from Hugging Face asks huggingface.co about that model (its name and files) and nothing else: no meeting, key or account goes with it.
- Long recordings are listened to on the device, so importing a two-hour file needs a few GB of free memory.
- Tell people when you're taking notes, and get consent where the law asks for it. The consent check at the start helps: it reminds you or says it for you, reads the replies, and keeps a record. It reads replies from the transcript, so it can miss or mishear one; it never stops a meeting by itself.
- The full privacy policy, including what Cocoon Cloud keeps: [mycocoon.life/privacy#notes](https://mycocoon.life/privacy#notes).

## Licence

Apache License 2.0, see [LICENSE](LICENSE) and [NOTICE](NOTICE). The code is yours to use, change and share, in free or paid products. If you pass on a copy, keep the LICENSE and NOTICE files with it and say which files you changed. Contributions come under the same licence, patent grant included.

The app also ships other people's open-source code: the speech recognition that runs on your computer (Transformers.js and ONNX Runtime), the Space Grotesk typeface and the dictation keys. Their licences are in full in `THIRD-PARTY-NOTICES.txt` inside the app; `npm install` writes it to `src/vendor`.

Built by [Ammar Ahamed](https://ammarahamed.life) at [Cocoon](https://mycocoon.life).

The Cocoon name, the "cocoon." wordmark and the Cocoon logo are trademarks of Cocoon and aren't covered by the Apache licence (see [TRADEMARKS.md](TRADEMARKS.md)). If you ship your own version, please give it your own name and icon.
