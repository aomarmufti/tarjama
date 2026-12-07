# Tarjama (ترجمة): live Arabic → English subtitles for YouTube

A Chrome extension that listens to the Arabic video you're watching and shows **live English subtitles**. It runs **entirely on your own computer** with OpenAI's open-source Whisper speech model, so it's **free and private**: no API keys, no accounts, nothing uploaded.

![Live subtitles](docs/live.png)

## How it works

1. A small **ت tab** sits on the right edge of YouTube. Drag it up or down; click it to open the panel (or press **Alt+Shift+T**, or click the toolbar icon).
2. Press **Start translating** and play an Arabic video.
3. The extension captures the video's sound (the video keeps playing normally) and cuts it at natural pauses.
4. **Whisper** transcribes each piece to Arabic on your computer (graphics card via WebGPU if you have one, otherwise the CPU).
5. The Arabic is translated to English by **Chrome's built-in on-device translator** when available, otherwise by a bundled free model (opus-mt, or the dialect-aware NLLB if you turn on *Better translations*).
6. Lines appear as **subtitles on the video** and in the **transcript panel** (click a line to jump to that moment).
7. The transcript is **saved per video**. When you rewatch, subtitles appear exactly on time with zero lag and no processing.

## Two modes

- **Instant (default, online):** the video's sound goes to Chrome's built-in speech recognition (Google's speech service, the same kind Google Translate uses), and words appear *while they're spoken*. English comes from Chrome's on-device translator. Near-zero delay even on slow laptops. If it can't run (no internet, older Chrome), Tarjama switches to Private by itself. Google keeps revising its guess as it hears more, so an Arabic word appears once it has stopped changing (about 0.3 s) and is never rewritten. On the video, captions work like YouTube and Netflix subtitles: one spoken phrase at a time (a clause, about 6–12 words), centred. **Word by word** (on by default): each Arabic word has its English directly underneath, looked up as soon as the word appears (about 2 s behind the speaker), so you can see which words go together and pick up the language as you watch. Below that is the whole phrase's natural English, once the phrase is finished. The Arabic and English on screen always belong to the same phrase, and each caption stays up long enough to read (by its length, like subtitles) before the next one replaces it, unless that would leave the captions more than a few seconds behind. Turn word by word off in settings for a plain Arabic line and English line. If YouTube's own captions are on, Tarjama's sit just above them.
- **Private (on this computer):** Whisper runs locally and nothing is uploaded, but subtitles arrive a few seconds after the speech, more on slow computers.

Choose in the panel's settings (⚙). A **floating box** (toggle under the Start button) shows the live line; drag its top bar to move it, drag its corner to resize, and use A−/A+ and ع/En to change the text.

## Install (Chrome, desktop)

1. Download `tarjama-extension.zip` and unzip it (or build it yourself, see below).
2. Go to `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the unzipped folder.
4. Open any YouTube video. The green **ت** tab appears on the right edge.
5. Optional but recommended: open **Settings → Check my computer** to see which model runs live on your machine.

The first Start downloads the speech model once (Fast ≈ 80 MB, Balanced ≈ 250 MB, Best ≈ 800 MB). After that it loads from the browser's cache.

## Quality and speed

| Setting | Model | Notes |
|---|---|---|
| **Auto** (default) | Best on a dedicated graphics card, Balanced on newer built-in graphics, otherwise Fast on the CPU (Balanced with 8+ CPU threads) | Measures its own speed and **steps down automatically** if it can't keep up live, and remembers that for next time |
| Fast | Whisper base | Quick but rough on dialects |
| Balanced | Whisper small | Good middle ground |
| Best | Whisper large-v3-turbo | Much better on Egyptian/Levantine speech; needs a graphics card to be live |

Measured on a 4-core cloud server **with no graphics card** (worse than a typical laptop), inside Chromium:

| Model | Time per 6.6 s of speech | Live? |
|---|---|---|
| Fast | 2.2 s (3.1× faster than speech) | ✅ |
| Balanced | 5.5 s (1.2×) | borderline |
| Best | 32 s (0.2×) | ❌ needs a graphics card |

The end-to-end test (Egyptian TV speech, Auto mode, same server) settled at **≈ 1.5–4.5 s behind the speech** after Auto stepped down to Fast. On a laptop with a graphics card, Best (turbo) should be several times faster. Run *Check my computer* to see your real numbers.

### Older laptops (built-in Intel graphics)

Older built-in graphics (Intel HD/UHD/Iris, roughly 2015–2020) support WebGPU but are often **slower than the CPU** and can stall on the big model. Tarjama uses the CPU on these by default. If the graphics card ever crashes, stalls while starting, or takes over a minute on a few seconds of speech, Tarjama **switches to the CPU by itself**, tells you, and remembers it. *Check my computer* tests Fast on both the graphics card and the CPU and saves whichever is better.

## Privacy and cost

- Audio and text never leave your computer. The only network requests download the open-source models from Hugging Face (once).
- No accounts, no API keys, no cost.

## Development

```bash
npm install
npm run build        # builds the extension into dist/
npm test             # unit tests (text clean-up, audio chunking)
npm run typecheck
# end-to-end (needs Playwright's Chromium; plays an Arabic test video on a local page)
node test/e2e/run.mjs --quality auto --media /path/to/dir-with-arabic-test.webm --replay
node test/e2e/check.mjs              # runs the "Check my computer" page headlessly
```

Layout:

- `src/content/`: the edge tab, panel, subtitle overlay and audio capture (runs on YouTube)
- `src/offscreen/`: hidden extension page that owns the AI workers and queues
- `src/workers/`: Whisper (speech → Arabic) and translation workers (transformers.js + ONNX Runtime Web)
- `src/shared/`: audio chunking (pause detection), Whisper output clean-up, model selection
- `src/check.ts` + `static/check.html`: the *Check my computer* speed test
- `bench/`: Node benchmarks used to choose the models

## Known limitations

- Desktop Chrome (or Edge/Brave) only. Mobile browsers don't run extensions.
- Whisper is trained mostly on Modern Standard Arabic. Strong dialects, fast speech, music and crosstalk lower accuracy, especially with the Fast model.
- Live mode is always a little behind (speech has to be heard before it can be transcribed). Rewatching a saved video has no lag.

## Credits

- Speech: [Whisper](https://github.com/openai/whisper) via [transformers.js](https://github.com/huggingface/transformers.js) ONNX conversions (`onnx-community/whisper-*`).
- Translation: Chrome's built-in Translator API; [opus-mt-ar-en](https://huggingface.co/Helsinki-NLP/opus-mt-ar-en); [NLLB-200](https://huggingface.co/facebook/nllb-200-distilled-600M).
- Speed-test sample: one sentence from the [ClArTTS](https://huggingface.co/datasets/MBZUAI/ClArTTS) corpus.
