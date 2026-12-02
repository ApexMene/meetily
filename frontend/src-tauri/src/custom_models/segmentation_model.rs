//! Fork: the voice activity model of the voiceprints (`crate::voiceprint::segment`): pyannote
//! segmentation-3.0 (ONNX export by onnx-community, 6 MB, MIT). Downloaded on
//! demand from Hugging Face (pinned commit, verified digest) into
//! `<app data>/models/speaker-segmentation/`; never part of the repository.

use super::download::download_files;
use super::hf::{self, Digest, RemoteFile};
use std::path::PathBuf;
use tauri::{AppHandle, Manager, Runtime};
use tokio_util::sync::CancellationToken;

const REPO: &str = "onnx-community/pyannote-segmentation-3.0";
const COMMIT: &str = "733a93b6473d019a773298e08cefa686894b1854";
const REPO_PATH: &str = "onnx/model.onnx";
pub const FILE: &str = "segmentation-3.0.onnx";
const SIZE: u64 = 5_986_908;
const SHA256: &str = "057ee564753071c0b09b5b611648b50ac188d50846bff5f01e9f7bbf1591ea25";

fn dir<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().app_data_dir().ok().map(|d| d.join("models").join("speaker-segmentation"))
}

/// The model file when installed.
pub fn model_path<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    dir(app).map(|d| d.join(FILE)).filter(|p| p.is_file())
}

/// Downloads the model unless it is installed.
pub async fn ensure_installed<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    if let Some(path) = model_path(app) {
        return Ok(path);
    }
    let root = dir(app).ok_or("app data directory unavailable")?;
    let staging = root.with_file_name(".speaker-segmentation.partial");
    let _ = std::fs::remove_dir_all(&staging);
    std::fs::create_dir_all(&staging).map_err(|e| e.to_string())?;
    let files = vec![RemoteFile { repo_path: REPO_PATH.into(), name: FILE.into(), size: SIZE, expected: Digest::Sha256(SHA256.into()), origin: None }];
    let client = hf::http_client()?;
    let cancel = CancellationToken::new();
    log::info!("voiceprint: downloading the voice activity model from {}", REPO);
    if let Err(error) = download_files(&client, REPO, COMMIT, &files, &staging, None, &cancel, &|_, _, _| {}).await {
        let _ = std::fs::remove_dir_all(&staging);
        return Err(error);
    }
    let _ = std::fs::remove_dir_all(&root);
    std::fs::rename(&staging, &root).map_err(|e| e.to_string())?;
    log::info!("voiceprint: voice activity model installed");
    Ok(root.join(FILE))
}
