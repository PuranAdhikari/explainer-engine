# How the pipeline works

This repo makes one short Nepali-English tech explainer reel a day (about 60–75 seconds, 1080×1920) for YouTube Shorts, TikTok, Facebook and Instagram, then hands over a posting pack (video, cover, captions) to post. A person only does two things: approve the script and approve the finished video, both from Telegram on a phone. Everything else runs on one Mac.

It was built for one creator (Puran Adhikari, Nepali-English, Kathmandu). The settings, prompts and pronunciation rules are his, and you'll want to change them for your own channel. See [What to change for your own channel](#what-to-change-for-your-own-channel).

## The flow at a glance

```mermaid
flowchart TD
    A["Curiosity Bank<br/>brand/curiosity-bank.json"] -->|"daily at DAILY_TIME,<br/>or /today, /find, own question"| B["Fact research<br/>research.js · Claude Haiku + web search"]
    B --> C["Script writer<br/>write-script.js · Gemini (Claude fallback)<br/>prompts/script-system.md"]
    C --> D["Reviewer<br/>review.js · OpenAI<br/>up to 2 revision rounds"]
    D --> E{"Telegram:<br/>approve script?"}
    E -->|"Rewrite / Different topic"| C
    E -->|"Approve"| F["Voice<br/>normalize.js → ElevenLabs v4<br/>with word timings"]
    F --> G["Visuals<br/>fetch-broll.js · Pixabay clips,<br/>own screenshots/videos, diagrams, icons"]
    G --> H["Render<br/>Remotion: timeline.mjs → Reel.jsx, Cover.jsx<br/>reel.mp4 + cover.png"]
    H --> I{"Telegram:<br/>approve video?"}
    I -->|"Re-voice / Swap or find clips /<br/>Re-render / Change cover"| F
    I -->|"Approve"| O["Posting pack in Telegram<br/>video, cover, captions"]
    I -->|"Approve"| Q["Instagram API<br/>posts by itself (optional)"]
    O --> K["YouTube Shorts"]
    O --> L["TikTok"]
    O --> M["Facebook"]
    O --> N["Instagram"]
    Q --> N
    K & L & M & N --> P["/stats: views per reel<br/>boosts topics that work"]
    P -.-> A
```

## Step by step

### 1. Pick a topic
Every reel answers one question a non-technical person in Nepal would ask ("How does Hello Sarkar 1111 work?"). The questions live in `brand/curiosity-bank.json`, about 100 of them, each scored for curiosity, evergreen value, visual potential and relevance to Nepal, and grouped into pillars.

At `DAILY_TIME` the bot either picks the best unused question itself (`AUTO_PICK=true`) or sends three options. It avoids the pillars of the last few reels and allows at most one career topic a week. You can also send `/find <words>` or type your own question. If `STOCK_MAX` approved reels are already waiting, it skips the day to save credits.

### 2. Research the facts
`src/research.js` runs once per reel: Claude Haiku with at most three web searches writes a short fact sheet (`research.md`) with sources. The script writer works only from this sheet, and rewrites reuse it, so research is paid for once.

### 3. Write the script
`src/write-script.js` asks **Google Gemini** (`src/gemini.js`) for a script, with Claude as the fallback (`SCRIPT_PROVIDER=claude` switches back). The rules live in `prompts/script-system.md`, with example scripts in `brand/examples/`.

A script is JSON that must match `schema/script.schema.json`:
- seven beats (hook, question, simple answer, example, deeper point, takeaway, call to action), each a **scene** with narration, on-screen text and a visual cue
- 600–900 characters of narration (longer only with `max_chars`)
- captions for each platform, a YouTube title, and a fact-check list

`src/sanitize.js` cleans the model's output (for example a full stop instead of "।" after an English word) and `src/lib.js` validates it.

### 4. Review
`src/review.js` sends the script to a different vendor's model (OpenAI) with `prompts/review-system.md`. The reviewer scores it and lists problems but never rewrites. The writer revises, at most two rounds, plus one optional polish pass (`POLISH`).

### 5. Approve the script (you)
Telegram shows the full script, scores and facts with **Approve · Rewrite · Different topic · Reject**. A rewrite takes a one-line note.

### 6. Voice
`src/normalize.js` turns the script into text the voice reads correctly:
- terms from `brand/pronunciation.json` (Khalti → खल्ती, 1111 → one one one one)
- English years and year ranges stay English ("twenty twenty-five twenty-six")
- Nepali fiscal years like २०८२/८३ are read in full
- other plain numbers become Nepali words (16,096 → सोह्र हजार छयानब्बे)
- रु. 500 is read रु पाँच सय, % becomes प्रतिशत

`src/tts.js` sends it to **ElevenLabs Eleven v4** with the creator's cloned voice and gets back the audio plus character timings. Captions still show the original spelling.

### 7. Visuals
Each scene's `visual_cue` decides what's on screen:
- **Stock clips:** `src/fetch-broll.js` searches Pixabay, prefers 4K or vertical footage, skips clips with brands or logos, and never reuses a clip in a reel.
- **Your own files:** `local_file` points to an image or video in the repo.
- **Screens:** `scene.screen` shows a screenshot that zooms to points and draws labelled highlights. Used for walkthroughs of websites and apps.
- **Animated diagrams:** `diagram.style` of `stack`, `flow` (a token moves down a chain), `steps` (a checklist ticks off) or `counter` (a number counts up).
- **Icons:** about 130 Tabler icons (MIT licence) in `render/src/icons.js`.

### 8. Render
`render/scripts/timeline.mjs` turns the script, word timings and visuals into a frame-by-frame timeline: scenes, cuts, captions with the current word highlighted, music at low volume, sound effects. Each reel gets the least-recently-used of six colour looks, so consecutive reels don't look the same. Remotion (`render/src/Reel.jsx`, `Cover.jsx`) renders `reel.mp4` (H.264, 30 fps) and `cover.png`, which uses a cut-out photo of the creator and an optional logo card.

### 9. Approve the video (you)
Telegram sends the cover and the reel with **Approve · Swap a clip · Re-voice · Find new clips · Re-render (same voice) · Change cover · Reject**, plus each platform's caption ready to copy.

### 10. Post
At `POST_REMINDER_TIME` the bot sends a **posting pack** to Telegram: the cover, the full-quality reel as a file, and each platform's caption, ready to post in each app. Instagram can post by itself through its official API (`src/instagram.js`, token set with `/instagram <token>`). The private version of this project also schedules all four sites automatically by driving a signed-in Chrome; that part isn't included here.

### 11. Learn from views
`/stats` asks for total views per recent reel. Pillars that get more views are picked more often.

## What runs where

| Piece | Service | Cost |
| --- | --- | --- |
| Fact research | Claude Haiku via API or a Claude subscription (`LLM_PROVIDER=claude-code`) | a few cents per reel |
| Script writing | Google Gemini (`GEMINI_MODEL`) | free tier by default |
| Review | OpenAI (`OPENAI_MODEL`) | a few cents per reel |
| Voice | ElevenLabs Eleven v4, cloned voice | Starter plan covers about 30 reels a month |
| Stock clips, music | Pixabay API | free |
| Render | Remotion, locally | free |
| Control panel | Telegram bot (grammy), polling, no server | free |

Spend per reel is saved in `output/<id>/usage.json`. `/cost` shows the month so far.

## Files a reel produces

Each reel gets a folder `output/r_YYYY_MM_DD_<slug>/`:

| File | What |
| --- | --- |
| `job.json` | status (`scripting` → `script_review` → `producing` → `final_review` → `ready_to_post` → `scheduled` → `posted`), cover choice, posting status |
| `research.md` | fact sheet with sources |
| `script.json`, `script.md` | the script, and a readable version |
| `voice.mp3`, `voice.alignment.json` | narration and character timings |
| `broll/`, `broll.json` | chosen clips and where they came from |
| `timeline.json` | what the renderer drew, frame by frame |
| `reel.mp4`, `cover.png` | the finished reel and cover |
| `usage.json` | spend for this reel |

## What to change for your own channel

| What | Where |
| --- | --- |
| Language, tone, script rules | `prompts/script-system.md`, `prompts/review-system.md`, `brand/examples/` |
| Pronunciation and number reading | `brand/pronunciation.json`, `src/normalize.js` (Nepali-specific) |
| Topics | `brand/curiosity-bank.json` |
| Handles, colours, looks | `render/src/theme.js` |
| Cover photos | `brand/photos/cutouts/` and `brand/photos/manifest.json` (the manifest is in the repo as an example; the photos are not) |
| Voice | your own ElevenLabs voice → `ELEVENLABS_VOICE_ID` |
| Posting time, daily time, time zone | `.env` (`POST_AT`, `DAILY_TIME`); the Mac's time zone is used |

## Not in this repo

Left out on purpose (see `.gitignore`): API keys (`.env`), the signed-in Chrome profile and Instagram token (`secrets/`), the creator's photos, voice recordings and finished reels, the background music (download it with `npm run music`), and third-party screenshots used in specific reels.
