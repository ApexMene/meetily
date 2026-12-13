//! Fork: Cohere Transcribe 2.0 Nano ONNX (int8) speech-to-text engine, used as a high-accuracy
//! multilingual "second opinion" in post-meeting re-transcription.
//!
//! Model directory (`AugmentedHearing/cohere-transcribe-2.0-nano-onnx`, Apache 2.0):
//! - `preprocessor.onnx`: `waveform` [1, L] f32 (16 kHz mono) -> `features` [1, T, 128] f32
//! - `encoder.int8.onnx`: `features` -> `cross_k`, `cross_v` [4, 1, 8, S, 128] f32
//! - `decoder.int8.onnx`: `input_ids` [1, N] i64, `past_k`, `past_v` [4, 1, 4, P, 128], `cross_k`, `cross_v`
//!                        -> `logits` [1, 16384], `present_k`, `present_v`
//! - `vocab.txt`: `piece id` per line

use ndarray::{Array2, ArrayD, IxDyn};
use ort::execution_providers::CPUExecutionProvider;
use ort::inputs;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::TensorRef;
use std::collections::HashMap;
use std::path::Path;

const MAX_CHUNK_SAMPLES: usize = 25 * 16_000; // 25s @ 16 kHz
const MIN_CHUNK_SAMPLES: usize = 160; // 10 ms @ 16 kHz
const MAX_DECODE_TOKENS: usize = 320;
const MAX_REPEAT_RUN: usize = 12;

const PROMPT_TOKENS: &[&str] = &[
    "\u{2581}",
    "<|startofcontext|>",
    "<|startoftranscript|>",
    "<|pnc|>",
    "<|verbatim|>",
    "<|unklang|>",
];

pub struct CohereModel {
    preprocessor: Session,
    encoder: Session,
    decoder: Session,
    vocab: Vec<String>,
    prompt_ids: Vec<i64>,
    eos_id: usize,
}

fn session_builder() -> Result<ort::session::builder::SessionBuilder, String> {
    crate::ensure_onnx_runtime_available().map_err(|e| e.to_string())?;
    let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(4);
    Session::builder()
        .and_then(|b| b.with_optimization_level(GraphOptimizationLevel::Level3))
        .and_then(|b| b.with_execution_providers(vec![CPUExecutionProvider::default().build()]))
        .and_then(|b| b.with_intra_threads(threads))
        .and_then(|b| b.with_inter_threads(1))
        .map_err(|e| e.to_string())
}

/// Fast check to distinguish a Cohere Nano ONNX folder from a NeMo CTC folder.
pub fn is_cohere_dir(dir: &Path) -> bool {
    dir.join("encoder.int8.onnx").is_file() && dir.join("decoder.int8.onnx").is_file()
}

/// Problems that make `dir` unusable as a Cohere Nano ONNX model, or None.
pub fn check_dir(dir: &Path) -> Option<String> {
    for file in ["preprocessor.onnx", "encoder.int8.onnx", "decoder.int8.onnx", "vocab.txt"] {
        if !dir.join(file).is_file() {
            return Some(format!("{} missing", file));
        }
    }
    None
}

fn parse_vocab(text: &str) -> Result<(Vec<String>, Vec<i64>, usize), String> {
    let mut pairs: Vec<(usize, String)> = Vec::new();
    let mut tok2id: HashMap<String, usize> = HashMap::new();
    for line in text.lines() {
        let Some((token, id)) = line.rsplit_once(' ') else { continue };
        let Ok(id) = id.trim().parse::<usize>() else { continue };
        tok2id.insert(token.to_string(), id);
        pairs.push((id, token.to_string()));
    }
    let size = pairs.iter().map(|(id, _)| id + 1).max().unwrap_or(0);
    if size == 0 {
        return Err("vocab.txt is empty".into());
    }
    let mut vocab = vec![String::new(); size];
    for (id, token) in pairs {
        vocab[id] = token;
    }
    let prompt_ids: Vec<i64> = PROMPT_TOKENS
        .iter()
        .filter_map(|t| tok2id.get(*t).map(|&id| id as i64))
        .collect();
    if prompt_ids.is_empty() {
        return Err("vocab.txt missing Cohere prompt tokens".into());
    }
    let eos_id = tok2id.get("<|endoftext|>").copied().unwrap_or(3);
    Ok((vocab, prompt_ids, eos_id))
}

fn decode_pieces(ids: &[usize], vocab: &[String]) -> String {
    let mut raw = String::new();
    for &id in ids {
        if let Some(tok) = vocab.get(id) {
            if tok.starts_with("<|") && tok.ends_with("|>") {
                continue;
            }
            raw.push_str(tok);
        }
    }
    raw.replace('\u{2581}', " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn argmax(slice: &[f32]) -> usize {
    slice
        .iter()
        .enumerate()
        .max_by(|a, b| a.1.partial_cmp(b.1).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(i, _)| i)
        .unwrap_or(0)
}

impl CohereModel {
    pub fn load(dir: &Path) -> Result<Self, String> {
        if let Some(problem) = check_dir(dir) {
            return Err(problem);
        }
        let vocab_text = std::fs::read_to_string(dir.join("vocab.txt")).map_err(|e| e.to_string())?;
        let (vocab, prompt_ids, eos_id) = parse_vocab(&vocab_text)?;
        let preprocessor = session_builder()?.commit_from_file(dir.join("preprocessor.onnx")).map_err(|e| e.to_string())?;
        let encoder = session_builder()?.commit_from_file(dir.join("encoder.int8.onnx")).map_err(|e| e.to_string())?;
        let decoder = session_builder()?.commit_from_file(dir.join("decoder.int8.onnx")).map_err(|e| e.to_string())?;
        log::info!("Cohere Nano ONNX model loaded from {:?} ({} tokens, prompt len {})", dir, vocab.len(), prompt_ids.len());
        Ok(Self { preprocessor, encoder, decoder, vocab, prompt_ids, eos_id })
    }

    fn transcribe_chunk(&mut self, samples: &[f32]) -> Result<String, String> {
        if samples.len() < MIN_CHUNK_SAMPLES {
            return Ok(String::new());
        }
        let waveform = Array2::from_shape_vec((1, samples.len()), samples.to_vec()).map_err(|e| e.to_string())?;
        let features: ArrayD<f32> = {
            let outputs = self
                .preprocessor
                .run(inputs![
                    "waveform" => TensorRef::from_array_view(waveform.view()).map_err(|e| e.to_string())?,
                ])
                .map_err(|e| e.to_string())?;
            outputs.get("features").ok_or("no features")?.try_extract_array::<f32>().map_err(|e| e.to_string())?.to_owned()
        };
        let (cross_k, cross_v): (ArrayD<f32>, ArrayD<f32>) = {
            let outputs = self
                .encoder
                .run(inputs![
                    "features" => TensorRef::from_array_view(features.view()).map_err(|e| e.to_string())?,
                ])
                .map_err(|e| e.to_string())?;
            let ck = outputs.get("cross_k").ok_or("no cross_k")?.try_extract_array::<f32>().map_err(|e| e.to_string())?.to_owned();
            let cv = outputs.get("cross_v").ok_or("no cross_v")?.try_extract_array::<f32>().map_err(|e| e.to_string())?.to_owned();
            (ck, cv)
        };

        let mut past_k = ArrayD::<f32>::zeros(IxDyn(&[4, 1, 4, 0, 128]));
        let mut past_v = ArrayD::<f32>::zeros(IxDyn(&[4, 1, 4, 0, 128]));
        let mut input_ids = Array2::from_shape_vec((1, self.prompt_ids.len()), self.prompt_ids.clone()).map_err(|e| e.to_string())?;

        let mut out_ids: Vec<usize> = Vec::new();
        let mut last_tok: Option<usize> = None;
        let mut repeat_run: usize = 0;

        for _ in 0..MAX_DECODE_TOKENS {
            let (next_tok, next_k, next_v) = {
                let outputs = self
                    .decoder
                    .run(inputs![
                        "input_ids" => TensorRef::from_array_view(input_ids.view()).map_err(|e| e.to_string())?,
                        "past_k" => TensorRef::from_array_view(past_k.view()).map_err(|e| e.to_string())?,
                        "past_v" => TensorRef::from_array_view(past_v.view()).map_err(|e| e.to_string())?,
                        "cross_k" => TensorRef::from_array_view(cross_k.view()).map_err(|e| e.to_string())?,
                        "cross_v" => TensorRef::from_array_view(cross_v.view()).map_err(|e| e.to_string())?,
                    ])
                    .map_err(|e| e.to_string())?;
                let logits = outputs.get("logits").ok_or("no logits")?.try_extract_array::<f32>().map_err(|e| e.to_string())?;
                let slice = logits.as_slice().ok_or("non-contiguous logits")?;
                let next_tok = argmax(slice);
                let pk = outputs.get("present_k").ok_or("no present_k")?.try_extract_array::<f32>().map_err(|e| e.to_string())?.to_owned();
                let pv = outputs.get("present_v").ok_or("no present_v")?.try_extract_array::<f32>().map_err(|e| e.to_string())?.to_owned();
                (next_tok, pk, pv)
            };
            if next_tok == self.eos_id {
                break;
            }
            if last_tok == Some(next_tok) {
                repeat_run += 1;
                if repeat_run >= MAX_REPEAT_RUN {
                    break;
                }
            } else {
                last_tok = Some(next_tok);
                repeat_run = 1;
            }
            out_ids.push(next_tok);
            past_k = next_k;
            past_v = next_v;
            input_ids = Array2::from_shape_vec((1, 1), vec![next_tok as i64]).map_err(|e| e.to_string())?;
        }

        Ok(decode_pieces(&out_ids, &self.vocab))
    }

    /// 16 kHz mono samples -> text. Long segments are split into 25s chunks.
    pub fn transcribe(&mut self, samples: &[f32]) -> Result<String, String> {
        if samples.len() < MIN_CHUNK_SAMPLES {
            return Ok(String::new());
        }
        if samples.len() <= MAX_CHUNK_SAMPLES {
            return self.transcribe_chunk(samples);
        }
        let mut parts = Vec::new();
        for chunk in samples.chunks(MAX_CHUNK_SAMPLES) {
            let text = self.transcribe_chunk(chunk)?;
            if !text.is_empty() {
                parts.push(text);
            }
        }
        Ok(parts.join(" "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_vocab_and_decodes_pieces() {
        let sample = "\u{2581} 0\n<|endoftext|> 3\n<|startofcontext|> 4\n<|startoftranscript|> 5\n<|pnc|> 6\n<|verbatim|> 7\n<|unklang|> 8\n\u{2581}Node 10\n.js 11\n\u{2581}build 12\n";
        let (vocab, prompt_ids, eos) = parse_vocab(sample).unwrap();
        assert_eq!(eos, 3);
        assert_eq!(prompt_ids, vec![0, 4, 5, 6, 7, 8]);
        assert_eq!(decode_pieces(&[10, 11, 12, 8], &vocab), "Node.js build");
    }
}
