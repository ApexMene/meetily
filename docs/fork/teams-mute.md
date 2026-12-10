# Don't record me when muted in Teams (fork)

Status: **implemented, to verify in a real Teams call** | Scope: Windows | On by default.
Settings › Recording › Microphone.

## What it does

While you are muted in a Teams call, Meetily records silence in place of your microphone. People
talking around you (office) stay out of the recording and the transcript. The others in the call
are still recorded. Unmute and you are recorded again. Teams and Windows are not changed.

## How

| Piece | File |
|---|---|
| Reads the Teams microphone button 4 times a second (UI Automation, hidden PowerShell) | `src-tauri/src/smart_audio/reader.rs` |
| Button name to state, shared state, loop with circuit breaker (unit tested) | `src-tauri/src/smart_audio/logic.rs` |
| Setting, start/stop with the recording | `src-tauri/src/smart_audio/mod.rs` |
| Microphone chunk to silence when muted | `src-tauri/src/audio/pipeline.rs` (`run`) |
| Switch | `src/components/ForkSettings.tsx` (`TeamsMuteSettings`) |

Button names understood: `Mute` / `Unmute`, `Disattiva audio` / `Riattiva audio` (and "il microfono").
The button is found by id `microphone-button`, otherwise by name.

## Fail safe

The microphone is recorded whenever the state is not known: no Teams, no call, button not found
or not understood, a reading older than 2 s, 3 failures in a row (reader off for the recording).
The silent-microphone alert is not affected: it reads the microphone before this step.

Limits: up to about 0.3 s of your voice can be lost right after unmuting, and as much office
sound can pass right after muting. Only Teams (new and classic); other apps: microphone recorded.

## Check it

Log `%APPDATA%\com.meetily.ai\logs\meetily.log`, lines `smart audio:`: transitions
`Open -> Muted`, the total `microphone excluded for N s`, and any button name not understood.
