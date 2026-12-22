# Advik — Self-Extending Local-LLM Personal AI Agent

**Advik** is a private, self-extending personal AI agent built for your **laptop** (local LLM host) and **Android phone** (native APK or installable PWA). Ask it to build any capability — trackers, checklists, calculators, notes, or timers — and Advik turns it into a live, reusable mini-app stored locally on your device.

---

## Downloads

Download directly from GitHub (or the **[v1.0.0 Release](https://github.com/enterparag-creator/advik/releases/tag/v1.0.0)**):
- **[`Advik.apk`](https://github.com/enterparag-creator/advik/raw/main/dist/Advik.apk)** — 54 KB signed Android APK (Android 7.0+ / `minSdk 24`, `targetSdk 34`) with a native zero-CORS HTTP bridge, Share sheet backup export, file picker import, voice input, vibration, and hardware Back navigation.
- **[`advik.zip`](https://github.com/enterparag-creator/advik/raw/main/dist/advik.zip)** — Standalone web PWA + laptop proxy server bundle.

---

## Option 1: Android APK + Laptop Local LLM *(Recommended)*

1. **Install `Advik.apk`** on your Android phone (allow *"Install unknown apps"* if prompted).
2. **Start a local LLM on your laptop** and let it accept LAN / Tailscale connections:
   - **Ollama:**
     ```bash
     ollama pull qwen2.5:7b
     OLLAMA_HOST=0.0.0.0 ollama serve
     ```
     *(Lighter laptops: `qwen2.5:3b` or `gemma3:4b`. Stronger GPUs: `qwen2.5:14b` or `llama3.1:8b`.)*
   - **LM Studio:** Load a model, start the Local Server on port `1234`, and enable network/LAN access.
   - **`llama.cpp`:** `llama-server -m your-model.gguf --host 0.0.0.0 --port 8080`
3. Open **Advik → Settings**, set **Base URL** to `http://<your-laptop-ip>:11434/v1` (or your [Tailscale](https://tailscale.com/) IP to use Advik from anywhere over mobile data), and tap **Test & Detect Models**.

> Because `Advik.apk` includes a native Android HTTP bridge (`AdvikNative.httpRequest`), it talks directly to Ollama/LM Studio over `http://` with **zero CORS errors**.

---

## Option 2: Laptop Server & Installable PWA (No APK needed)

No `pip install` or `npm install` required — Python 3 stdlib only.

- **Linux / macOS:** `./start_advik.sh`
- **Windows:** Double-click `start_advik.bat`
- **Custom LLM port (e.g., LM Studio) + optional PIN:**
  ```bash
  python3 server/advik_server.py --llm-url http://127.0.0.1:1234 --pin 482910
  ```

Open the printed **Android LAN** (or **Tailscale**) URL in Android Chrome → **Settings → Test & Detect Models** → menu (`⋮`) → **Add to Home screen**.

---

## What Advik Can Build

Just ask in **Chat**:
- *"Create a habit tracker"*
- *"Build an EMI calculator"*
- *"Make a grocery checklist"*
- *"Create a gym workout log"*
- *"Build a meditation timer"*
- *"Add a payment mode field to Daily Expenses"*
- *"₹240 lunch"*, *"Add milk to groceries"*, or *"Note: call Rahul at 6pm"*

When your laptop is asleep or unreachable, Advik automatically falls back to **Offline Builder** mode so you can still capture entries, use every installed mini-app, and synthesize declarative capabilities.

---

## Repository Layout

```text
.
├── index.html, styles.css, app.js   # Shared Advik app & declarative capability runtime
├── manifest.json, sw.js, icon.svg   # PWA metadata & offline shell cache
├── server/advik_server.py           # Zero-dependency laptop server & /llm/v1 CORS proxy
├── start_advik.sh / start_advik.bat # One-click laptop launchers
├── android/                         # Native Android WebView wrapper (no Gradle needed)
│   ├── AndroidManifest.xml
│   ├── build_apk.sh                 # Reproducible aapt2 + javac + d8 + apksigner build
│   ├── src/com/advik/agent/MainActivity.java
│   └── res/                         # Colors, theme, and mdpi..xxxhdpi icons
└── dist/                            # Pre-built Advik.apk & advik.zip
```

## Rebuild the APK Yourself

```bash
chmod +x android/build_apk.sh
./android/build_apk.sh
```

Output is written to `android/build/Advik.apk` (uses your `ANDROID_HOME` with `build-tools/35.0.0` and `platforms/android-35`, plus JDK 8+ and Python 3).

---

## Privacy & Security

- **100% local data:** Capabilities, entries, memory notes, and chat history stay on your device (`localStorage`), with JSON Backup/Restore.
- **No `eval()`:** Dynamic calculator formulas run inside a custom recursive-descent arithmetic parser (`+ - * / ^ pow round min max abs sqrt floor ceil`).
- **Auto-repair retry:** Slightly malformed JSON from small local LLMs triggers one automatic repair turn.
- **Note:** Keep the repo's `.gitignore` intact so local signing keystores (`*.jks`) are never committed.
