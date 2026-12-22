# Advik — Self-Extending Local-LLM Personal AI Agent

**Advik** is a private, self-extending personal AI agent that runs **directly on your Android phone** (built-in `llama.cpp` engine — no laptop, Mac, LM Studio, or Termux needed) and also works with a **double-click on macOS**.

Ask Advik to build any capability — trackers, checklists, calculators, notes, or timers — and it turns your request into a live, reusable mini-app stored locally on your device.

---

## Downloads (v2.0.0)

Grab directly from GitHub (or the **[v2.0.0 Release](https://github.com/enterparag-creator/advik/releases/tag/v2.0.0)**):
- **[`Advik.apk` (2.7 MB)](https://github.com/enterparag-creator/advik/raw/main/dist/Advik.apk)** — All-in-one Android APK (`arm64-v8a`, Android 7.0+) with **built-in `llama.cpp`**, one-tap `.gguf` model downloads, local `.gguf` import, zero-CORS laptop bridge, Share sheet export, voice input, vibration, and Back button navigation.
- **[`advik.zip`](https://github.com/enterparag-creator/advik/raw/main/dist/advik.zip)** — Full laptop/Mac PWA + zero-dependency Python proxy + double-click macOS launchers.

---

## 1. Standalone Android (No Laptop, No Termux, No LM Studio)

1. Download and install **[`Advik.apk`](https://github.com/enterparag-creator/advik/raw/main/dist/Advik.apk)** *(allow "Install unknown apps" if prompted)*.
2. Open **Advik → Settings → On-Device Models (Built-In)**.
3. Tap **Download** on a model that matches your phone's RAM (or tap **Import `.gguf` file** if you already have one):
   - **Qwen 2.5 1.5B Instruct (`Q4_K_M`, 1.04 GB)** — fast, great for **6 GB+ RAM** phones
   - **Qwen 2.5 3B Instruct (`Q4_K_M`, 1.96 GB)** — strongest capability JSON on **8 GB+ RAM** phones
   - **SmolLM2 1.7B Instruct (`Q4_K_M`, 0.98 GB)** — lightweight & snappy
4. Once downloaded, Advik loads it automatically in-app and remembers it across restarts. From then on, **just tap the Advik icon** — everything runs 100% offline inside one app.

*(Optional: You can still switch **Engine Mode** in Settings to connect to Ollama/LM Studio on a laptop or Mac over Wi-Fi or Tailscale whenever you want bigger 7B–14B models.)*

---

## 2. Double-Click Launch on macOS

1. Clone or unzip **`advik.zip`** on your Mac (e.g., to `~/advik`).
2. Run once in Terminal to clear macOS quarantine and put a shortcut on your Desktop:
   ```bash
   chmod +x mac/install_mac.sh && ./mac/install_mac.sh
   ```
3. From then on, just **double-click `Advik.command`** (or **`mac/Advik.app`**):
   - Auto-starts Ollama if installed and not already running
   - Starts Advik's local server & CORS proxy (`:8765`)
   - Opens Advik in its own standalone app window

---

## 3. Linux / Windows

- **Linux:** `./start_advik.sh`
- **Windows:** Double-click `start_advik.bat`

---

## Repository Layout

```text
.
├── index.html, styles.css, app.js        # Shared Advik app & declarative capability runtime
├── manifest.json, sw.js, icon.svg        # PWA metadata & offline shell cache
├── Advik.command                         # Double-clickable macOS launcher
├── mac/Advik.app & mac/install_mac.sh    # macOS .app bundle & one-step setup
├── server/advik_server.py                # Zero-dependency laptop server & /llm/v1 CORS proxy
├── start_advik.sh / start_advik.bat      # Linux / Windows launchers
├── android/                              # Native Android APK + JNI llama.cpp wrapper
│   ├── AndroidManifest.xml
│   ├── build_apk.sh
│   ├── jni/CMakeLists.txt & advik_llama.cpp
│   ├── src/com/advik/agent/AdvikLlama.java & MainActivity.java
│   └── res/                              # Colors, theme, and mdpi..xxxhdpi icons
└── dist/                                 # Pre-built Advik.apk (v2.0.0) & advik.zip
```

---

## Privacy & Security

- **100% local data:** Capabilities, entries, memory notes, downloaded `.gguf` models, and chat history stay on your device.
- **No `eval()`:** Dynamic calculator formulas run through a custom recursive-descent math parser (`+ - * / ^ pow round min max abs sqrt floor ceil`).
- **Standard system deps only:** `libadvik_llama.so` statically links `llama.cpp` + `ggml` + `c++_static` with 16 KB page alignment (`-Wl,-z,max-page-size=16384`).
- **No committed secrets:** Local signing keystores (`*.jks`) and build caches are ignored via `.gitignore`.
