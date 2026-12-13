# Local ASR CPU Benchmarks — Italian + English Code-Switching

> **TL;DR**: Replacing `FastConformer IT` with **Cohere Transcribe 2.0 Nano (ONNX int8)** in Meetily's post-call pipeline cuts Word Error Rate by **33% vs Parakeet Ultra** (`3.41%` vs `5.10%`) and **69% vs FastConformer IT** (`11.08%`), hits **100% recall on English tech/finance terms**, runs **23% faster than Parakeet on CPU** (`9.0x` real-time), and handles full IT↔EN code-switching inside the same call. For **live** transcription on CPU, **Parakeet Ultra int8** remains the clear winner over Nemotron 3.5 Streaming ONNX int4.

---

## Test Rig & Methodology

| Component | Specification |
| --- | --- |
| **CPU** | 13th Gen Intel Core i5-1335U (6 cores / 12 threads, AVX2 + AVX-VNNI, CPU-only) |
| **Memory** | 7.6 GB RAM (WSL2 on Windows 11, Linux kernel `6.18.58`) |
| **Inference Runtime** | `onnxruntime 1.32.0` (`CPUExecutionProvider`), `onnx-asr 0.13.0`, `onnxruntime-genai 0.20.0`, Python `3.12.16` |
| **Isolation** | Strict sequential execution (1 model at a time, `gc.collect()` between runs, zero CPU contention) |
| **Metrics** | Normalized WER & CER via `jiwer 4.0.0` (lowercase, punctuation stripped, apostrophes normalized), Real-Time Factor (`RTF = infer_s / audio_s`), Speed Multiplier (`1 / RTF`), Time-to-First-Word (`TTFW`), Process CPU % across all 12 threads, Peak RSS MB |
| **Date** | 2026-12-13 |

### Dataset (27.2 min total audio, 16 kHz mono WAV)

1. **YouTube Italian Tech & Finance (4 clips, 21.2 min, 2,792 reference words)** — **human-uploaded Italian subtitles only** (`yt-dlp --write-subs --sub-langs it`, auto-captions excluded):
   - `yt_ai_giussani` — *Is AI training us not to think?* (TEDxBellinzona, 5m17s, 634 words)
   - `yt_fin_bitcoin` — *Bitcoin and the end of money* (TEDxVerona, 5m18s, 836 words)
   - `yt_tech_bigdata` — *Big Data & Collective Intelligence* (TEDxTrento, 5m17s, 691 words — note: human editor omitted spoken filler words, creating a ~12% WER floor across all models)
   - `yt_ai_perfetti` — *How to Raise Humans in the Age of AI* (TEDxForli, 5m18s, 631 words)
2. **Real Corporate Teams Meetings (3 clips, 6.0 min)** — recorded via Meetily (`meetily-recordings`), dense Italian speech with English engineering terms (`Node.js`, `build`, `container`, `Python`, `Copilot`, `API`, `token`, `MCP server`, `tool`, `match`).
3. **Same-Call IT↔EN Code-Switching Probe (76.2s)** — `[Teams IT Node.js 20s]` → `[Pure English Speech 36.2s]` → `[Teams IT Copilot 20s]`.

---

## 1. Overall Leaderboard (CPU, Full YouTube Dataset)

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="charts/asr-wer-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="charts/asr-wer-light.svg">
    <img alt="ASR Word Error Rate Benchmark" src="charts/asr-wer-light.svg" width="760">
  </picture>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="charts/asr-speed-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="charts/asr-speed-light.svg">
    <img alt="ASR CPU Throughput Benchmark" src="charts/asr-speed-light.svg" width="760">
  </picture>
</p>

Lower WER is better. Higher Speed (`Nx RT`) is faster.

| Rank | Model | Quant / Size | License | WER (3 Verbatim) | WER (All 4) | EN/Tech Recall | Speed (`1/RTF`) | 1h Call Time | TTFW | CPU % | Peak RAM |
| :---: | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **1** | **Cohere Transcribe 2.0 Nano** (`<\|it\|>`) | ONNX int8 · 723 MB | Apache 2.0 | **3.41%** | **6.54%** | **14/14 (100%)** | **9.0x RT** (`0.111`) | **6.6 min** | 2.06s | 70.6% | 1.70 GB |
| **2** | **Parakeet Ultra v3** (Post-call, 25s) | ONNX int8 · 637 MB | CC-BY-4.0 | **5.10%** | **7.74%** | 13/14 (93%) | **6.9x RT** (`0.144`) | **8.6 min** | 4.28s | 60.7% | 1.81 GB |
| **3** | **FastConformer IT** (Post-call legacy) | ONNX fp32 · 457 MB | CC-BY-4.0 | **11.08%** | **14.29%** | 9/14 (64%) | **26.3x RT** (`0.038`) | **2.3 min** | 1.24s | 57.3% | 1.28 GB |
| **4** | **Parakeet Ultra v3** (Live sim, 3.5s) | ONNX int8 · 637 MB | CC-BY-4.0 | **18.23%** | **20.63%** | 12/14 (86%) | **5.8x RT** (`0.173`) | — | **0.93s** | 92.5% | 1.41 GB |

### Per-Clip WER Breakdown (%)

| Model | `yt_ai_giussani` (AI) | `yt_fin_bitcoin` (Finance) | `yt_ai_perfetti` (AI) | `yt_tech_bigdata` (Edited Subs) | Missed EN/Tech Terms |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **Cohere Nano ONNX int8** | **3.31%** | **3.12%** | **3.80%** | 15.94% | *None* |
| **Parakeet Ultra (25s)** | 4.57% | 5.04% | 5.70% | **15.65%** | `ChatGPT` |
| **FastConformer IT (25s)** | 11.99% | 9.71% | 11.55% | 23.91% | `ChatGPT`, `OpenAI`, `like`, `Bitcoin`, `PayPal` |
| **Parakeet Ultra (3.5s live)** | 15.77% | 25.78% | 13.13% | 27.83% | `ChatGPT`, `business` |

---

## 2. Live Streaming Head-to-Head (CPU, Apples-to-Apples 4.0 min Subset)

Evaluated on identical subtitle-aligned 2-minute windows (`yt_ai_giussani_2m` + `yt_fin_bitcoin_2m`).

| Model | Mode | WER (Avg) | AI WER | Finance WER | Speed (`1/RTF`) | RTF | TTFW | CPU % (12 threads) | Peak RAM |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Cohere Nano ONNX int8** | Post-call (25s) | **2.73%** | 3.40% | 2.07% | 8.9x RT | 0.112 | 2.04s | 70.5% | 1.66 GB |
| **Parakeet Ultra int8** | Post-call (25s) | **4.92%** | 5.11% | 4.73% | 8.2x RT | 0.122 | 3.04s | 61.0% | 1.80 GB |
| **FastConformer IT** | Post-call (25s) | **14.39%** | 18.72% | 10.06% | 26.3x RT | 0.038 | 0.94s | 55.8% | 1.26 GB |
| **Parakeet Ultra int8** | **Live (3.5s)** | **25.45%** | 23.40% | 27.51% | **5.7x RT** | **0.174** | **0.60s** | 92.8% | 1.39 GB |
| **Nemotron 3.5 Streaming 0.6B** | **Live (560ms)** | **71.21%** | 66.38% | 76.04% | **1.06x RT** | **0.942** | 0.81s / 69.3s | **98.8%** | 1.68 GB |

**Decision**: Keep **Parakeet Ultra int8** for live transcription. Nemotron 3.5 ASR Streaming ONNX int4 saturates all 12 CPU threads (`98.8%`), drops entire sentences, and produced an empty transcript on 1 minute of real Teams audio.

---

## 3. Real Corporate Teams Audio & Code-Switching (IT ↔ EN)

### A. Mid-Sentence English Terms in Italian Teams Calls

| Clip | Target Terms | Cohere Nano ONNX int8 | Parakeet Ultra (Post-call) | FastConformer IT (Legacy) |
| :--- | :--- | :--- | :--- | :--- |
| **Node.js & Docker** | `Node.js`, `build`, `container`, `file`, `Python` | **5/5** — *"in **Node.js** non c'è nessuna **build** da fare puoi modificare i **file** dentro il **container**... **Python**"* | **4/5** — *"in **9.js** non c'è nessuna **build** da fare puoi modificare i **fare** dentro il **container**"* | **0/5** — *"Toinojs non c'è nessun **obbente** da fare per modificare i **fili** entro il **contenente**... **paton**"* |
| **Copilot & API** | `Copilot`, `API`, `token`, `premium` | **4/4** — *"di sicuro **Copilot** espone **API**, quello sì. I **token** vengono pagati"* | **3/4** — *"di sicuro **Copy lo** dispone **api**, quello sì i **token** vengono pagati"* | **1/4** — *"coi **pj anche spugnati**, quello sì. I **tocken** vengono pagati"* |
| **MCP Server** | `Vitale`, `allarmi`, `MCP`, `server`, `tool`, `match` | **6/6** — *"lista degli **allarmi** le prendeva da **Vitale**... **MCP server**... **match** con i **tool**"* | **5/6** — *"lista dell'**abine** prendeva da **Vitalia**... **MCP server**... **match** con i **tool**"* | **2/6** — *"ospitale... lista dell'**rbine** vendeva da abitare"* |

### B. Same-Call Language Switch (`IT Tech` → `Pure English` → `IT Tech`)

| Model | IT Segment (Node.js) | Full English Segment (36.2s) | IT Segment (Copilot) | Verdict |
| :--- | :---: | :---: | :---: | :--- |
| **Cohere Nano (`<\|unklang\|>`)** | Accurate | Accurate (*"Congress began funding the Obscenity Initiative..."*) | Accurate | **Recommended default** for mixed IT/EN calls |
| **Cohere Nano (`<\|it\|>`)** | Accurate | Accurate (identical to `<\|unklang\|>`) | Accurate | Safe fallback |
| **Parakeet Ultra (Post-call)** | Good (`9.js` miss) | Accurate | Good (`Copy lo` miss) | Strong complementary model |
| **FastConformer IT** | Garbled | **Total collapse** (*"cispiegenfing Abservi ... judasi Fytees"*) | Garbled | Unsuitable for bilingual/tech calls |

---

## 4. Recommended 3-Stage Hybrid Pipeline & Claude Haiku 5.5 Cost

```mermaid
flowchart LR
    Audio["Teams / Mic Audio"] --> Live["1. Live: Parakeet Ultra int8\n(3.5s chunks | TTFW < 1s | RTF 0.17)"]
    Audio --> PostA["2a. Post-call A: Parakeet Ultra int8\n(Transducer TDT | RTF 0.144)"]
    Audio --> PostB["2b. Post-call B: Cohere Nano ONNX int8\n(Encoder-Decoder | <unklang> | RTF 0.111)"]
    PostA --> Merge["3. Fusion: Claude Haiku 5.5\n(cleanup.rs | 60-segment chunks)"]
    PostB --> Merge
    Merge --> Final["Final Clean Transcript\n(IT + EN terms & code-switching preserved)"]
```

### Why Replacing `FastConformer IT` with `Cohere Nano` Works So Well
- **Architectural diversity**: Parakeet Ultra (FastConformer-TDT transducer) + Cohere Nano (Encoder-Decoder Transformer) make uncorrelated errors, giving Claude Haiku two genuinely strong readings to fuse.
- **Drop-in fit**: Meetily already implements 2-model post-call fusion in `frontend/src-tauri/src/post_meeting/retranscribe.rs` and `cleanup.rs` (`A: ... | B: ...`, `CHUNK = 60` segments).
- **Haiku 5.5 Fusion Cost** (`$1 / MTok` input, `$5 / MTok` output):
  - **30-min meeting** (~4,000 words, ~12.2k input tok + ~5.5k output tok): **~$0.04 / meeting**
  - **60-min meeting** (~8,000 words, ~24.4k input tok + ~11k output tok): **~$0.08 / meeting**

---

## Model Sources

- **Cohere Transcribe 2.0 Nano (ONNX int8)**: [`AugmentedHearing/cohere-transcribe-2.0-nano-onnx`](https://huggingface.co/AugmentedHearing/cohere-transcribe-2.0-nano-onnx) (base: [`CohereLabs/cohere-transcribe-2.0-nano`](https://huggingface.co/CohereLabs/cohere-transcribe-2.0-nano), Apache 2.0)
- **Parakeet Ultra v3 (ONNX int8)**: [`Masterx/parakeet-tdt-0.6b-ultra-onnx`](https://huggingface.co/Masterx/parakeet-tdt-0.6b-ultra-onnx)
- **FastConformer IT (ONNX)**: [`OpenVoiceOS/stt_it_fastconformer_hybrid_large_pc_onnx`](https://huggingface.co/OpenVoiceOS/stt_it_fastconformer_hybrid_large_pc_onnx)
- **Nemotron 3.5 ASR Streaming 0.6B (ONNX int4)**: [`onnx-community/nemotron-3.5-asr-streaming-0.6b-onnx-int4`](https://huggingface.co/onnx-community/nemotron-3.5-asr-streaming-0.6b-onnx-int4) (base: [`nvidia/nemotron-3.5-asr-streaming-0.6b`](https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b))
