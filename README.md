# Explainer Engine

Makes one Nepali-English tech explainer reel a day for **YouTube Shorts, TikTok, Facebook and Instagram**. You approve the script and the finished video from Telegram; a Mac does the rest and sends you a posting pack (video, cover, captions) ready to post.

- **How it works, with a diagram:** [docs/how-it-works.md](docs/how-it-works.md)

> This is a snapshot of a working private project, shared as a portfolio piece and for reference. It runs one creator's channel, so expect his settings throughout. Licensed MIT (see `LICENSE`).

Built for Puran Adhikari's channel. The prompts, pronunciation rules, handles and topics are his. [What to change for your own channel](docs/how-it-works.md#what-to-change-for-your-own-channel) lists where they live.

## What's not in this repo

Left out on purpose (see `.gitignore`); you'll need your own:

- **API keys:** `.env` (copy `.env.example`)
- **Instagram token:** `secrets/` (created by `/instagram`)
- **Automatic browser scheduling:** the private version also books reels on all four sites by driving a signed-in Chrome. It's left out here: it depends on one person's accounts, breaks when sites change their pages, and automated posting through a website may not be allowed by every platform's terms.
- **Cover photos:** `brand/photos/cutouts/` (the `manifest.json` next to them shows the format)
- **Cloned voice:** your own ElevenLabs voice ID
- **Background music:** run `npm run music` to download the Pixabay tracks listed in `brand/music/sources.json`
- **Finished reels** (`output/`) and the third-party screenshots used in specific reels

## Setup

Needs macOS (for autostart), Node 20+, Google Chrome and ffmpeg.

```bash
npm install
cd render && npm install && cd ..
cp .env.example .env      # then fill in the keys below
npm run music             # background tracks
npm test                  # unit tests
npm run check-voice       # ElevenLabs key, voice and credits
```

Keys in `.env`:

| Key | For | Where to get it |
| --- | --- | --- |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | script writing | aistudio.google.com → Get API key (free tier by default; `GEMINI_TIER=paid` to track cost) |
| `OPENAI_API_KEY`, `OPENAI_MODEL` | second-opinion review | platform.openai.com |
| `ANTHROPIC_API_KEY` **or** `LLM_PROVIDER=claude-code` + `CLAUDE_CODE_OAUTH_TOKEN` | fact research, fallback writer | console.anthropic.com, or a Claude subscription (below) |
| `ELEVENLABS_API_KEY`, `ELEVENLABS_VOICE_ID`, `ELEVENLABS_MODEL_ID` | voice | ElevenLabs → API keys; Voices → your clone → Voice ID; Eleven v4 (Multilingual v2 has no Nepali) |
| `PIXABAY_API_KEY` | stock clips | pixabay.com/api/docs |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | control panel | @BotFather → `/newbot`; the bot tells you the chat ID on `/start` |

Optional: `DAILY_TIME` (e.g. 08:00), `AUTO_PICK`, `POST_AT` (e.g. 6:00 PM), `STOCK_MAX` (3), `SCRIPT_RESEARCH`, `RESEARCH_MODEL`, `POLISH`, `SCRIPT_PROVIDER=claude`. Each is explained in `.env.example`.

## The Telegram bot

The bot is the control panel. It runs on the Mac and polls Telegram, so there's no server or public URL.

```bash
npm run bot                        # run in a terminal, or:
npm run autostart -- install       # start now and at every login, restart on crash
npm run autostart -- status | logs | restart | uninstall
```

It keeps the Mac awake while plugged in. To wake it every morning: `sudo pmset repeat wakeorpoweron MTWRFSU 06:55:00`.

**A normal day**
1. At `DAILY_TIME` the bot picks a question from the Curiosity Bank (or sends three options if `AUTO_PICK=false`), researches it, writes the script and has it reviewed.
2. You get the script with scores and facts: **✅ Approve · ✏️ Rewrite · 🔀 Different topic · ❌ Reject**.
3. Approve → voice → visuals → render. You get the cover and reel: **✅ Approve · 🔁 Swap a clip · 🎙️ Re-voice · 🔎 Find new clips · 🔄 Re-render (same voice) · 🖼 Change cover (new text, different photo or style) · ❌ Reject · 📤 Already posted it myself**, plus each platform's caption.
4. Approve → at `POST_REMINDER_TIME` the bot sends a **posting pack**: the cover, the full-quality reel and each platform's caption, ready to post. Instagram can post itself through its official API (below).

**Commands**

| Command | Does |
| --- | --- |
| `/today` | make a reel now (auto topic) |
| `/ideas` | pick from three topics |
| `/find <words>` | find a topic (or just type the words) |
| `/script` | continue anything waiting: scripts, videos, posting |
| `/pack` | resend a finished reel's posting pack |
| `/say <word> = <how to say it>` | fix how the voice says a word |
| `/instagram <token>` | set up Instagram API posting |
| `/stats` | record views per reel, so better-performing topics come up more |
| `/cost`, `/status`, `/bank` | spend this month, recent reels, Curiosity Bank counts |
| `/restart` | restart after the current task finishes |
| `/restart now` | stop whatever is running and restart straight away |

## Instagram auto-posting

Instagram can post by itself through its official API:
 create a Meta app with Instagram login, generate a token, send `/instagram <token>`. Needs `brew install cloudflared` (Instagram fetches the video from a short-lived link). The token refreshes weekly.

## Running steps by hand

```bash
npm run script -- --question "Why do browsers use so much RAM?" --take "Tabs are small programs" --research
npm run reel -- output/<id>                 # voice → clips → render (finished steps are skipped)
npm run reel -- output/<id> --revoice       # after editing the narration
npm run reel -- output/<id> --reclips       # pick all clips again
npm run reel -- output/<id> --no-voice      # silent preview, no ElevenLabs credits
npm run render -- output/<id>               # render only
npm run render -- output/<id> --preview     # half-size quick render (reel-preview.mp4)
npm run render -- output/<id> --cover-only
npm run render -- output/<id> --still 60,400,1200
npm run broll -- output/<id> --scene 4 --skip 1   # swap one scene's clip
npm run validate -- samples/*.json
npm run studio                              # Remotion live editor
```

## Writing scripts

A script is JSON matching `schema/script.schema.json`: seven beats as scenes, 600–900 characters of narration (`max_chars` raises it for walkthroughs), platform captions, a YouTube title and a fact-check list. Low-confidence facts are removed.

What a scene can show (set in the scene or its `visual_cue`):
- a Pixabay stock clip (default): 4K or vertical preferred, clips with brands or logos skipped, no repeats within a reel
- `local_file`: your own image or video from the repo
- `screen`: a screenshot that zooms to points (`focus`) and draws labelled boxes (`highlights`)
- `diagram` with `style`: `stack`, `flow`, `steps` or `counter` (`from`, `to`, `prefix`, `suffix`)
- icons: Tabler icon names (MIT licence) or emoji

Reel-level options: `caption_style: "compact"` (smaller captions, more words each) and `look` (0–5, to force a colour look; otherwise the least-recently-used one is picked).

## Pronunciation and numbers

`src/normalize.js` prepares the text for the voice; captions keep the original spelling.

- Terms in `brand/pronunciation.json`, e.g. `2FA → Two FA`, `Khalti → खल्ती`, `1111 → one one one one`. Add one from Telegram with `/say`, or edit the file, add a test in `test/normalize.test.js` and run `npm test`.
- English years and ranges stay English: `2025/26 → twenty twenty-five twenty-six`.
- Nepali fiscal years are read in full: `२०८२/८३ → दुई हजार बयासी-त्रियासी`.
- Other numbers become Nepali words: `16,096 → सोह्र हजार छयानब्बे`. Numbers before English units stay English.
- `रु. 500` → रु पाँच सय, `%` → प्रतिशत. `{{n:2028}}` leaves a number exactly as written.
- In mixed sentences ending with an English word, the script uses `.` rather than `।`.

## Video

- 1080×1920, 30 fps, H.264 CRF 17, AAC 192 kbps.
- Captions are timed from ElevenLabs' character timings, current word highlighted.
- Six colour looks rotate so consecutive reels look different. Handles and colours: `render/src/theme.js`.
- The cover uses a cut-out photo from `brand/photos/` (a different one from recent reels) and can carry a logo card (`coverLogo` in `job.json`).
- Music from `brand/music/` at low volume; sound effects in `brand/sfx/` (`npm run sfx` regenerates them).
- Remotion downloads its own headless browser on a Mac; elsewhere set `BROWSER_EXECUTABLE`.

## Costs

Each reel's spend is shown in Telegram and saved in `output/<id>/usage.json`; `/cost` gives the month. Gemini's free tier covers script writing (Google may use free-tier data to improve its products). Research runs once per reel on Claude Haiku with at most three searches. OpenAI review is a few cents. ElevenLabs Starter covers about 30 reels a month at 700–850 characters each.

### Use a Claude subscription instead of the API

1. Install Claude Code: `curl -fsSL https://claude.ai/install.sh | bash`.
2. `claude setup-token`, log in, copy the token.
3. In `.env`: `LLM_PROVIDER=claude-code` and `CLAUDE_CODE_OAUTH_TOKEN=<token>`.
4. `npm run autostart -- install` so the bot finds `claude`.

## Tests

```bash
npm test           # unit tests (pronunciation, numbers, captions, Gemini, Instagram, …)
```
