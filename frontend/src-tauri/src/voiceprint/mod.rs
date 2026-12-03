//! Fork: who the remote participants are, from their voice. Optional post-meeting step, off by
//! default; recording and transcription never depend on it.
//!
//! After a meeting, the transcript segments that `speakers` labelled as system audio ("the
//! others") are embedded with a small WeSpeaker ONNX model, grouped by similarity and compared
//! with the voiceprints of people already named. The result is `speaker_ids.json` in the meeting
//! folder: every group gets the name of the matching voiceprint or a neutral "Other n", which the
//! clean-up and the recap show to Claude as a hint (`[system: Anna]`). A group is named by the
//! user (`voiceprint_name_cluster`) or, when `active_speakers.json` exists (names read from the
//! meeting window while it ran), by time alignment; naming stores the voiceprint, so the same
//! voice is recognised in later meetings.
//!
//! The microphone is never embedded: it is "you". Any failure (no model, no network, short or
//! broken audio) only skips the step.

mod cluster;
mod fbank;
mod model;
mod names;
mod segment;

use crate::fork_store::Store;
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Manager, Runtime};

const IDS_FILE: &str = "speaker_ids.json";
/// Input of the optional active speaker reader: `[{"start": s, "end": s, "name": "..."}]`.
const ACTIVE_FILE: &str = "active_speakers.json";
/// A voiceprint averages at most this many samples, so it keeps adapting.
const MAX_SAMPLES: u32 = 20;
const SAMPLE_RATE: f64 = 16_000.0;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    /// Average-linkage stop: two groups of pieces merge while their mean cosine similarity is at
    /// least this. Lower = fewer voices.
    pub cluster_threshold: f32,
    /// Cosine similarity to give a group the name of a known voice.
    pub match_threshold: f32,
    /// A voice needs at least this much speech (seconds); smaller groups join the closest voice.
    pub min_seconds: f64,
    /// Upper bound on the voices of one meeting; 0 = automatic.
    pub max_voices: usize,
    /// Custom speaker embedding model (.onnx, 80-bin fbank input); empty = built-in WeSpeaker ResNet34.
    pub model_path: String,
    /// Settings format. Files written before 2 hold the old greedy threshold (0.55).
    #[serde(default)]
    pub version: u32,
}

const SETTINGS_VERSION: u32 = 2;
/// Measured on 6 AMI meetings, clean and Opus (~/diar-eval/README.md).
const DEFAULT_CLUSTER_THRESHOLD: f32 = 0.35;
const DEFAULT_MIN_SECONDS: f64 = 10.0;

impl Default for Settings {
    fn default() -> Self {
        Self {
            enabled: false,
            cluster_threshold: DEFAULT_CLUSTER_THRESHOLD,
            match_threshold: 0.55,
            min_seconds: DEFAULT_MIN_SECONDS,
            max_voices: 0,
            model_path: String::new(),
            version: SETTINGS_VERSION,
        }
    }
}

impl Settings {
    /// Keeps every value in a usable range; an old file gets the new grouping defaults.
    fn sanitized(mut self) -> Self {
        if self.version < SETTINGS_VERSION {
            self.cluster_threshold = DEFAULT_CLUSTER_THRESHOLD;
            self.min_seconds = DEFAULT_MIN_SECONDS;
            self.version = SETTINGS_VERSION;
        }
        let finite = |v: f32, d: f32| if v.is_finite() { v } else { d };
        self.cluster_threshold = finite(self.cluster_threshold, DEFAULT_CLUSTER_THRESHOLD).clamp(0.05, 0.95);
        self.match_threshold = finite(self.match_threshold, 0.55).clamp(0.05, 0.99);
        self.min_seconds = if self.min_seconds.is_finite() { self.min_seconds.clamp(0.0, 300.0) } else { DEFAULT_MIN_SECONDS };
        self.max_voices = self.max_voices.min(50);
        self.model_path = self.model_path.trim().to_string();
        self
    }

    fn grouping(&self) -> cluster::Grouping {
        cluster::Grouping { threshold: self.cluster_threshold, min_seconds: self.min_seconds, max_voices: (self.max_voices > 0).then_some(self.max_voices) }
    }

    /// The custom model file when set and present.
    fn custom_model(&self) -> Option<std::path::PathBuf> {
        Some(std::path::PathBuf::from(&self.model_path)).filter(|p| !self.model_path.is_empty() && p.is_file())
    }

    /// Tag stored with each voiceprint: voiceprints of different models are not comparable.
    fn model_tag(&self) -> String {
        self.custom_model().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())).unwrap_or_default()
    }
}

fn settings<R: Runtime>(app: &AppHandle<R>) -> Settings {
    SETTINGS.get(app).sanitized()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Person {
    name: String,
    /// Model file name of the custom model that produced the embedding; empty = built-in.
    #[serde(default)]
    model: String,
    embedding: Vec<f32>,
    samples: u32,
    updated: String,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
struct Voiceprints {
    people: Vec<Person>,
}

static SETTINGS: Store<Settings> = Store::new("voiceprints/settings.json");
static VOICEPRINTS: Store<Voiceprints> = Store::new("voiceprints/voiceprints.json");
static LIVE_MODEL: std::sync::Mutex<Option<(std::path::PathBuf, model::SpeakerModel)>> = std::sync::Mutex::new(None);

/// Fork: real-time speaker identification on a single live audio chunk (works on Meet, Zoom,
/// Teams, or any system audio without depending on Teams UI). Uses only the already-installed
/// WeSpeaker ONNX model and enrolled voiceprints; returns None immediately if unavailable.
pub fn identify_live_chunk<R: Runtime>(
    app: &AppHandle<R>,
    samples: &[f32],
    sample_rate: u32,
) -> Option<String> {
    if samples.is_empty() || sample_rate == 0 {
        return None;
    }
    let settings = settings(app);
    let tag = settings.model_tag();
    let store = VOICEPRINTS.get(app);
    if !store.people.iter().any(|p| p.model == tag) {
        return None;
    }

    // Resample to 16 kHz mono if needed
    let mono_16k: std::borrow::Cow<'_, [f32]> = if sample_rate == 16_000 {
        std::borrow::Cow::Borrowed(samples)
    } else {
        let ratio = sample_rate as f64 / 16_000.0;
        let out_len = ((samples.len() as f64) / ratio).floor() as usize;
        if out_len < (model::MIN_SECONDS * 16_000.0) as usize {
            return None;
        }
        let mut out = Vec::with_capacity(out_len);
        for i in 0..out_len {
            let pos = i as f64 * ratio;
            let idx = pos as usize;
            let frac = (pos - idx as f64) as f32;
            let a = samples[idx];
            let b = samples.get(idx + 1).copied().unwrap_or(a);
            out.push(a + (b - a) * frac);
        }
        std::borrow::Cow::Owned(out)
    };

    if mono_16k.len() < (model::MIN_SECONDS * 16_000.0) as usize {
        return None;
    }

    let path = settings.custom_model().or_else(|| crate::custom_models::speaker_model::model_path(app))?;
    let mut guard = LIVE_MODEL.lock().ok()?;
    if guard.as_ref().map_or(true, |(loaded, _)| *loaded != path) {
        *guard = model::SpeakerModel::load(&path).ok().map(|m| (path.clone(), m));
    }
    let (_, speaker_model) = guard.as_mut()?;
    let embedding = speaker_model.embed(&mono_16k).ok().flatten()?;
    let people: Vec<&Person> = store.people.iter().filter(|p| p.model == tag).collect();
    let (idx, _) = cluster::best_match(&embedding, people.iter().map(|p| p.embedding.as_slice()), settings.match_threshold)?;
    people.get(idx).map(|p| p.name.clone())
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Group {
    id: usize,
    /// "Other 1", "Other 2"...
    label: String,
    name: Option<String>,
    seconds: f64,
    centroid: Vec<f32>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
struct Piece {
    start: f64,
    end: f64,
    group: usize,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Ids {
    groups: Vec<Group>,
    pieces: Vec<Piece>,
    /// Where two remote voices speak together (segmentation model).
    #[serde(default)]
    overlaps: Vec<(f64, f64)>,
}

pub fn load_ids(folder: &Path) -> Ids {
    std::fs::read(folder.join(IDS_FILE)).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

impl Ids {
    /// Start of the first piece of a voice: where the transcript jumps when its name is clicked.
    fn first(&self, group: usize) -> Option<f64> {
        self.pieces.iter().filter(|p| p.group == group).map(|p| p.start).min_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal))
    }

    /// Another voice of this meeting already called `name` (case ignored).
    fn same_name(&self, group: usize, name: &str) -> Option<usize> {
        self.groups.iter().find(|g| g.id != group && g.name.as_deref().is_some_and(|n| n.eq_ignore_ascii_case(name))).map(|g| g.id)
    }

    /// Moves the pieces of `from` into `into`: one voice, centroid weighted by speech time.
    fn merge(&mut self, from: usize, into: usize) -> Result<(), String> {
        let source = self.groups.iter().find(|g| g.id == from).cloned().ok_or("Voice not found")?;
        let target = self.groups.iter_mut().find(|g| g.id == into).ok_or("Voice not found")?;
        if target.centroid.len() == source.centroid.len() {
            let (a, b) = (target.seconds.max(0.1) as f32, source.seconds.max(0.1) as f32);
            let mut mixed: Vec<f32> = target.centroid.iter().zip(&source.centroid).map(|(x, y)| x * a + y * b).collect();
            cluster::normalize(&mut mixed);
            target.centroid = mixed;
        }
        target.seconds += source.seconds;
        self.pieces.iter_mut().filter(|p| p.group == from).for_each(|p| p.group = into);
        self.groups.retain(|g| g.id != from);
        Ok(())
    }

    /// Name (or neutral label) of who speaks in `start..end`. Two names ("Anna + Marco") when a
    /// second voice also takes a real part of the line, for example when they talk over each other.
    pub fn who(&self, start: f64, end: f64) -> Option<String> {
        let spans: Vec<(f64, f64, usize)> = self.pieces.iter().map(|p| (p.start, p.end, p.group)).collect();
        let main = names::cluster_at(&spans, start, end)?;
        let name = |id: usize| self.groups.iter().find(|g| g.id == id).map(|g| g.name.clone().unwrap_or_else(|| g.label.clone()));
        let first = name(main)?;
        let second = names::second_at(&spans, start, end, main).and_then(name).filter(|n| *n != first);
        Some(match second {
            Some(second) => format!("{} + {}", first, second),
            None => first,
        })
    }

    /// True when two voices overlap inside `start..end`.
    pub fn overlapped(&self, start: f64, end: f64) -> bool {
        self.overlaps.iter().any(|&(s, e)| s < end && e > start)
    }
}

/// Fork: tag shown to Claude for a segment, e.g. `[system: Anna]`; the plain tag without a name.
pub fn hint_tag(source: crate::speakers::Source, ids: &Ids, start: Option<f64>, end: Option<f64>) -> String {
    use crate::speakers::Source;
    let who = match (source, start, end) {
        (Source::System, Some(start), Some(end)) => {
            ids.who(start, end).map(|name| if ids.overlapped(start, end) { format!("{} (talking over each other)", name) } else { name })
        }
        (Source::Both, Some(start), Some(end)) => ids.who(start, end),
        _ => None,
    };
    match (source, who) {
        (Source::Both, Some(name)) => format!("[mic + system: {}]", name.replace(['[', ']', '\n'], " ")),
        (_, Some(name)) => format!("[system: {}]", name.replace(['[', ']', '\n'], " ")),
        (_, None) => source.tag().to_string(),
    }
}

/// Added to the explanation of the tags when names are present.
pub const NAMES_HELP: &str = "[system: Name] = computer audio, voice recognised as Name (\"Other n\" = a voice not named yet).";

fn valid_name(name: &str) -> Option<String> {
    let name = name.trim();
    let ok = !name.is_empty() && name.chars().count() <= 60 && !name.chars().any(char::is_control) && !name.contains(['[', ']']);
    ok.then(|| name.to_string())
}

/// Adds a sample to the voiceprint of `name` (created when new).
fn enroll<R: Runtime>(app: &AppHandle<R>, name: &str, embedding: &[f32]) -> Result<(), String> {
    if embedding.is_empty() || embedding.iter().any(|v| !v.is_finite()) {
        return Err("invalid voice sample".into());
    }
    let tag = settings(app).model_tag();
    let mut store = VOICEPRINTS.get(app);
    let now = chrono::Utc::now().to_rfc3339();
    match store.people.iter_mut().find(|p| p.name.eq_ignore_ascii_case(name) && p.model == tag) {
        Some(person) if person.embedding.len() == embedding.len() => {
            let mut mixed: Vec<f32> = person.embedding.iter().zip(embedding).map(|(old, new)| old * person.samples as f32 + new).collect();
            cluster::normalize(&mut mixed);
            person.embedding = mixed;
            person.samples = (person.samples + 1).min(MAX_SAMPLES);
            person.updated = now;
        }
        Some(person) => {
            person.embedding = embedding.to_vec(); // a different model produced the old one
            person.samples = 1;
            person.updated = now;
        }
        None => store.people.push(Person { name: name.to_string(), model: tag, embedding: embedding.to_vec(), samples: 1, updated: now }),
    }
    VOICEPRINTS.set(app, store)
}

fn read_active(folder: &Path) -> Vec<(f64, f64, String)> {
    #[derive(Deserialize)]
    struct Entry {
        start: f64,
        end: f64,
        name: String,
    }
    let entries: Vec<Entry> = std::fs::read(folder.join(ACTIVE_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    entries
        .into_iter()
        .filter(|e| e.start.is_finite() && e.end.is_finite() && e.end > e.start)
        .filter_map(|e| valid_name(&e.name).map(|name| (e.start, e.end, name)))
        .collect()
}

/// Post-meeting step. Never fails the job: problems are logged. Skipped while recording, so it
/// never competes with the transcription for the CPU.
pub async fn run<R: Runtime>(app: &AppHandle<R>, pool: &sqlx::SqlitePool, meeting_id: &str) {
    if !settings(app).enabled {
        return;
    }
    if let Err(error) = analyze(app, pool, meeting_id).await {
        log::warn!("voiceprint: {} skipped: {}", meeting_id, error);
    }
}

/// Groups the voices of one meeting now, also when the automatic step is off.
async fn analyze<R: Runtime>(app: &AppHandle<R>, pool: &sqlx::SqlitePool, meeting_id: &str) -> Result<usize, String> {
    let settings = settings(app);
    if crate::audio::recording_commands::is_recording().await {
        return Err("Meetily is recording; try again after the meeting".into());
    }
    let folder: Option<(Option<String>,)> = sqlx::query_as("SELECT folder_path FROM meetings WHERE id = ?").bind(meeting_id).fetch_optional(pool).await.ok().flatten();
    let Some(folder) = folder.and_then(|(f,)| f).filter(|f| !f.trim().is_empty()).map(std::path::PathBuf::from) else {
        return Err("meeting folder not found".into());
    };
    // Fork: older meetings get the newer labels too (e.g. "both" for lines with you and a remote voice).
    crate::speakers::tag_meeting(pool, meeting_id, folder.as_path()).await;
    let started = std::time::Instant::now();
    let groups = run_inner(app, pool, meeting_id, folder.as_path(), &settings).await?;
    log::info!("voiceprint: {} voices in {} ({:.0}s)", groups, meeting_id, started.elapsed().as_secs_f64());
    Ok(groups)
}

async fn run_inner<R: Runtime>(app: &AppHandle<R>, pool: &sqlx::SqlitePool, meeting_id: &str, folder: &Path, settings: &Settings) -> Result<usize, String> {
    let runs = crate::speakers::load(folder);
    if runs.is_empty() {
        return Err("no speaker timeline".into());
    }
    let rows: Vec<(Option<f64>, Option<f64>)> = sqlx::query_as("SELECT audio_start_time, audio_end_time FROM transcripts WHERE meeting_id = ? ORDER BY audio_start_time")
        .bind(meeting_id)
        .fetch_all(pool)
        .await
        .map_err(|e| e.to_string())?;
    let spans = system_spans(&rows, &runs);
    let _ = std::fs::remove_file(folder.join(IDS_FILE)); // never keep the result of an older transcript
    if spans.is_empty() {
        return Ok(0);
    }
    let model_path = match settings.custom_model() {
        Some(path) => path,
        None => {
            if !settings.model_path.is_empty() {
                log::warn!("voiceprint: custom model {} not found, using the built-in one", settings.model_path);
            }
            crate::custom_models::speaker_model::ensure_installed(app).await?
        }
    };
    // Optional: without the segmentation model each transcript line is one voice, as before.
    let segmentation_path = match crate::custom_models::segmentation_model::ensure_installed(app).await {
        Ok(path) => Some(path),
        Err(error) => {
            log::warn!("voiceprint: no overlap detection: {}", error);
            None
        }
    };
    let audio_path = crate::audio::retranscription::find_audio_file(folder).map_err(|e| e.to_string())?;
    type Embedded = Vec<((f64, f64), Option<Vec<f32>>)>;
    let (embedded, short, overlaps) = tokio::task::spawn_blocking(move || -> Result<(Embedded, Embedded, Vec<(f64, f64)>), String> {
        let decoded = crate::audio::decoder::decode_audio_file(&audio_path).map_err(|e| e.to_string())?;
        let samples = decoded.to_whisper_format();
        let mut model = model::SpeakerModel::load(&model_path)?;
        let mut segmenter = segmentation_path.and_then(|path| segment::Segmenter::load(&path).map_err(|e| log::warn!("voiceprint: segmentation model: {}", e)).ok());
        let mut out = Vec::with_capacity(spans.len());
        let mut short = Vec::new();
        let mut overlaps = Vec::new();
        for &(start, end) in &spans {
            // One voice per turn when the segmentation model splits the line; else the whole line.
            let mut pieces = vec![(start, end)];
            if let Some(seg) = segmenter.as_mut() {
                match seg.split(&samples, start, end) {
                    Ok(split) => {
                        overlaps.extend(split.overlaps);
                        let (turns, brief): (Vec<(f64, f64)>, Vec<(f64, f64)>) = split.turns.into_iter().partition(|(s, e)| e - s >= model::MIN_SECONDS);
                        // Short turns get a voice later, only when the line also has a long one.
                        if !turns.is_empty() {
                            for (from_s, to_s) in brief.into_iter().filter(|(s, e)| e - s >= model::MIN_SHORT_SECONDS) {
                                let from = ((from_s * SAMPLE_RATE) as usize).min(samples.len());
                                let to = ((to_s * SAMPLE_RATE) as usize).min(samples.len());
                                if to > from {
                                    short.push(((from_s, to_s), model.embed_min(&samples[from..to], model::MIN_SHORT_SECONDS).unwrap_or(None)));
                                }
                            }
                        }
                        if !turns.is_empty() {
                            pieces = turns;
                        }
                    }
                    Err(error) => log::warn!("voiceprint: segmentation {:.0}s: {}", start, error),
                }
            }
            for (from_s, to_s) in pieces {
                let from = ((from_s * SAMPLE_RATE) as usize).min(samples.len());
                let to = ((to_s * SAMPLE_RATE) as usize).min(samples.len());
                // One bad piece must not lose the others.
                out.push(((from_s, to_s), if to > from { model.embed(&samples[from..to]).unwrap_or(None) } else { None }));
            }
        }
        Ok((out, short, overlaps))
    })
    .await
    .map_err(|e| format!("embedding task: {}", e))??;
    let (kept_spans, kept): (Vec<(f64, f64)>, Vec<Vec<f32>>) = embedded.into_iter().filter_map(|(s, e)| e.map(|e| (s, e))).unzip();
    if kept.is_empty() {
        return Ok(0);
    }
    let seconds: Vec<f64> = kept_spans.iter().map(|(start, end)| end - start).collect();
    let labels = cluster::group(&kept, &seconds, &settings.grouping());
    let count = labels.iter().copied().max().map_or(0, |m| m + 1);
    let mut pieces: Vec<Piece> = kept_spans.iter().zip(&labels).map(|(&(start, end), &group)| Piece { start, end, group }).collect();
    // Short turns (0.3-1.2 s): nearest voice by its duration-weighted centroid; they never add a voice.
    let (short_spans, short_vecs): (Vec<(f64, f64)>, Vec<Vec<f32>>) = short.into_iter().filter_map(|(s, e)| e.map(|e| (s, e))).unzip();
    let centers = cluster::weighted_centroids(&kept, &labels, &seconds);
    for (&(start, end), group) in short_spans.iter().zip(cluster::nearest(&short_vecs, &centers)) {
        pieces.push(Piece { start, end, group });
    }
    pieces.sort_by(|a, b| a.start.partial_cmp(&b.start).unwrap_or(std::cmp::Ordering::Equal));
    let tag = settings.model_tag();

    let known = VOICEPRINTS.get(app);
    let triples: Vec<(f64, f64, usize)> = pieces.iter().map(|p| (p.start, p.end, p.group)).collect();
    let by_time = names::vote(&triples, &read_active(folder));
    let mut groups = Vec::with_capacity(count);
    for id in 0..count {
        let members: Vec<&[f32]> = kept.iter().zip(&labels).filter(|(_, &l)| l == id).map(|(e, _)| e.as_slice()).collect();
        let centroid = cluster::centroid(&members);
        let seconds = pieces.iter().filter(|p| p.group == id).map(|p| p.end - p.start).sum();
        let people: Vec<&Person> = known.people.iter().filter(|p| p.model == tag).collect();
        let matched = cluster::best_match(&centroid, people.iter().map(|p| p.embedding.as_slice()), settings.match_threshold);
        let name = by_time.get(&id).cloned().or_else(|| matched.map(|(i, _)| people[i].name.clone()));
        if let Some(name) = &name {
            // Named by time alignment, or recognised with a clear margin: the voiceprint learns.
            let learn = by_time.contains_key(&id) || matched.is_some_and(|(_, score)| score >= settings.match_threshold + 0.1);
            if learn {
                if let Err(error) = enroll(app, name, &centroid) {
                    log::warn!("voiceprint: cannot update the voiceprint of {}: {}", name, error);
                }
            }
        }
        groups.push(Group { id, label: format!("Other {}", id + 1), name, seconds, centroid });
    }
    let ids = Ids { groups, pieces, overlaps };
    crate::fork_store::write_json(&folder.join(IDS_FILE), &ids).map_err(|e| e.to_string())?;
    Ok(count)
}

/// Segments dominated by system audio and long enough to embed.
fn system_spans(rows: &[(Option<f64>, Option<f64>)], runs: &[crate::speakers::Run]) -> Vec<(f64, f64)> {
    rows.iter()
        .filter_map(|(start, end)| start.zip(*end))
        .filter(|(start, end)| start.is_finite() && end.is_finite() && end - start >= model::MIN_SECONDS)
        .filter(|(start, end)| crate::speakers::dominant(runs, *start, *end) == Some(crate::speakers::Source::System))
        .collect()
}

// --- commands -------------------------------------------------------------------------------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PersonView {
    name: String,
    samples: u32,
    updated: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GroupView {
    id: usize,
    label: String,
    name: Option<String>,
    seconds: f64,
    /// Fork: start of the voice's first piece (seconds), for "jump to the first line".
    first: Option<f64>,
}

impl GroupView {
    fn of(ids: &Ids, g: &Group) -> Self {
        GroupView { id: g.id, label: g.label.clone(), name: g.name.clone(), seconds: g.seconds, first: ids.first(g.id) }
    }
}

#[tauri::command]
pub async fn voiceprint_settings_get<R: Runtime>(app: AppHandle<R>) -> Settings {
    settings(&app)
}

/// Saves the grouping settings (threshold, minimum seconds, voice cap, custom model).
/// A custom model must exist and load; `enabled` is left as it is.
#[tauri::command]
pub async fn voiceprint_set_settings<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Result<Settings, String> {
    let current = self::settings(&app);
    let next = Settings { enabled: current.enabled, version: SETTINGS_VERSION, ..settings }.sanitized();
    if !next.model_path.is_empty() {
        let path = std::path::PathBuf::from(&next.model_path);
        if !path.is_file() || path.extension().map_or(true, |e| !e.eq_ignore_ascii_case("onnx")) {
            return Err("The model must be an existing .onnx file".into());
        }
        let probe = path.clone();
        tokio::task::spawn_blocking(move || -> Result<(), String> {
            let mut model = model::SpeakerModel::load(&probe)?;
            model.embed(&vec![0.01_f32; 32_000])?.map(|_| ()).ok_or_else(|| "the model gave no embedding".to_string())
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("The model does not work: {}", e))?;
    }
    SETTINGS.set(&app, next.clone())?;
    Ok(next)
}

/// Turns the step on or off; the model is downloaded by the first job that needs it.
#[tauri::command]
pub async fn voiceprint_set_enabled<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Result<(), String> {
    let mut settings = settings(&app);
    settings.enabled = enabled;
    SETTINGS.set(&app, settings)
}

#[tauri::command]
pub async fn voiceprint_list<R: Runtime>(app: AppHandle<R>) -> Vec<PersonView> {
    // One entry per name, from the voiceprint of the model in use when there is one.
    let tag = settings(&app).model_tag();
    let mut people = VOICEPRINTS.get(&app).people;
    people.sort_by_key(|p| p.model != tag);
    let mut seen = std::collections::HashSet::new();
    people.into_iter().filter(|p| seen.insert(p.name.to_lowercase())).map(|p| PersonView { name: p.name, samples: p.samples, updated: p.updated }).collect()
}

#[tauri::command]
pub async fn voiceprint_delete<R: Runtime>(app: AppHandle<R>, name: String) -> Result<(), String> {
    let mut store = VOICEPRINTS.get(&app);
    store.people.retain(|p| p.name != name);
    VOICEPRINTS.set(&app, store)
}

async fn meeting_folder<R: Runtime>(app: &AppHandle<R>, meeting_id: &str) -> Result<std::path::PathBuf, String> {
    let state = app.try_state::<crate::state::AppState>().ok_or("Meetily is still starting")?;
    let folder: Option<(Option<String>,)> = sqlx::query_as("SELECT folder_path FROM meetings WHERE id = ?")
        .bind(meeting_id)
        .fetch_optional(state.db_manager.pool())
        .await
        .map_err(|e| e.to_string())?;
    folder.and_then(|(f,)| f).filter(|f| !f.trim().is_empty()).map(std::path::PathBuf::from).ok_or_else(|| "meeting folder not found".to_string())
}

/// The voices found in a meeting.
#[tauri::command]
pub async fn voiceprint_meeting_speakers<R: Runtime>(app: AppHandle<R>, meeting_id: String) -> Result<Vec<GroupView>, String> {
    let folder = meeting_folder(&app, &meeting_id).await?;
    let ids = load_ids(&folder);
    Ok(ids.groups.iter().map(|g| GroupView::of(&ids, g)).collect())
}

/// Finds the voices of a saved meeting on request (button in Meeting details).
#[tauri::command]
pub async fn voiceprint_analyze<R: Runtime>(app: AppHandle<R>, meeting_id: String) -> Result<Vec<GroupView>, String> {
    let state = app.try_state::<crate::state::AppState>().ok_or("Meetily is still starting")?;
    let pool = state.db_manager.pool().clone();
    analyze(&app, &pool, &meeting_id).await?;
    voiceprint_meeting_speakers(app, meeting_id).await
}

/// Who else is already called `name`, so the user can say whether it is the same person.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct NameCheck {
    /// Label of another voice of this meeting with the same name.
    same_meeting: Option<String>,
    /// A saved voiceprint has this name and does not sound like this voice.
    known_elsewhere: bool,
}

/// Fork: checks a name before `voiceprint_name_cluster`. Two people can share a first name, so
/// the same name is never merged without asking.
#[tauri::command]
pub async fn voiceprint_name_check<R: Runtime>(app: AppHandle<R>, meeting_id: String, group: usize, name: String) -> Result<NameCheck, String> {
    let name = valid_name(&name).ok_or("Invalid name")?;
    let folder = meeting_folder(&app, &meeting_id).await?;
    let ids = load_ids(&folder);
    let entry = ids.groups.iter().find(|g| g.id == group).ok_or("Voice not found")?;
    let same_meeting = ids.same_name(group, &name).and_then(|id| ids.groups.iter().find(|g| g.id == id)).map(|g| g.label.clone());
    let settings = settings(&app);
    let tag = settings.model_tag();
    let store = VOICEPRINTS.get(&app);
    let saved: Vec<&Person> = store.people.iter().filter(|p| p.model == tag && p.name.eq_ignore_ascii_case(&name)).collect();
    let known_elsewhere = !saved.is_empty() && !saved.iter().any(|p| cluster::cosine(&entry.centroid, &p.embedding) >= settings.match_threshold);
    Ok(NameCheck { same_meeting, known_elsewhere })
}

/// Names a voice of a meeting; the voiceprint is kept for the next meetings. When another voice
/// of the meeting already has the name, `merge` must be true (the user said it is the same
/// person): the two voices become one.
#[tauri::command]
pub async fn voiceprint_name_cluster<R: Runtime>(app: AppHandle<R>, meeting_id: String, group: usize, name: String, merge: Option<bool>) -> Result<(), String> {
    let name = valid_name(&name).ok_or("Invalid name")?;
    let folder = meeting_folder(&app, &meeting_id).await?;
    let mut ids = load_ids(&folder);
    let entry = ids.groups.iter_mut().find(|g| g.id == group).ok_or("Voice not found")?;
    let centroid = entry.centroid.clone();
    entry.name = Some(name.clone());
    if let Some(other) = ids.same_name(group, &name) {
        if merge != Some(true) {
            return Err(format!("Another voice of this meeting is already called {}", name));
        }
        ids.merge(group, other)?;
    }
    enroll(&app, &name, &centroid)?;
    crate::fork_store::write_json(&folder.join(IDS_FILE), &ids).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ids() -> Ids {
        let group = |id: usize, name: Option<&str>, seconds: f64, centroid: Vec<f32>| Group { id, label: format!("Other {}", id + 1), name: name.map(str::to_string), seconds, centroid };
        Ids {
            groups: vec![group(0, Some("Marco"), 30.0, vec![1.0, 0.0]), group(1, None, 10.0, vec![0.0, 1.0])],
            pieces: vec![Piece { start: 5.0, end: 20.0, group: 0 }, Piece { start: 2.0, end: 4.0, group: 1 }, Piece { start: 30.0, end: 38.0, group: 1 }],
            overlaps: Vec::new(),
        }
    }

    #[test]
    fn finds_the_first_piece_and_the_same_name() {
        let ids = ids();
        assert_eq!(ids.first(1), Some(2.0));
        assert_eq!(ids.first(7), None);
        assert_eq!(ids.same_name(1, "marco"), Some(0));
        assert_eq!(ids.same_name(0, "Marco"), None, "a voice does not clash with itself");
        assert_eq!(ids.same_name(1, "Marco Rossi"), None);
    }

    #[test]
    fn merges_two_voices_into_one() {
        let mut ids = ids();
        ids.merge(1, 0).unwrap();
        assert_eq!(ids.groups.len(), 1);
        assert_eq!(ids.groups[0].seconds, 40.0);
        assert!(ids.pieces.iter().all(|p| p.group == 0));
        assert_eq!(ids.first(0), Some(2.0));
        let c = &ids.groups[0].centroid;
        assert!(c[0] > c[1] && c[1] > 0.0, "weighted by speech time: {:?}", c);
        assert!(ids.who(30.0, 38.0).as_deref() == Some("Marco"));
    }
}
