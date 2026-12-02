//! Fork: records the default microphone on its own thread (cpal streams are not Send).

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{mpsc, Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

/// Long dictations stop here by themselves.
const MAX: Duration = Duration::from_secs(6 * 60);

pub struct Capture {
    stop: Arc<AtomicBool>,
    level: Arc<AtomicU32>,
    thread: Option<JoinHandle<(Vec<f32>, u32)>>,
}

fn push(buffer: &Mutex<Vec<f32>>, level: &AtomicU32, channels: usize, data: impl Iterator<Item = f32>) {
    let mut mono = Vec::new();
    let mut frame = Vec::with_capacity(channels);
    for s in data {
        frame.push(s);
        if frame.len() == channels {
            mono.push(frame.iter().sum::<f32>() / channels as f32);
            frame.clear();
        }
    }
    if mono.is_empty() {
        return;
    }
    let rms = (mono.iter().map(|s| s * s).sum::<f32>() / mono.len() as f32).sqrt();
    level.store(rms.to_bits(), Ordering::Relaxed);
    if let Ok(mut b) = buffer.lock() {
        b.extend_from_slice(&mono);
    }
}

impl Capture {
    pub fn start() -> Result<Self, String> {
        let stop = Arc::new(AtomicBool::new(false));
        let level = Arc::new(AtomicU32::new(0));
        let (ready, ready_rx) = mpsc::channel::<Result<(), String>>();
        let (thread_stop, thread_level) = (stop.clone(), level.clone());
        let thread = std::thread::spawn(move || {
            let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
            let opened = (|| -> Result<(cpal::Stream, u32), String> {
                let device = cpal::default_host().default_input_device().ok_or("No microphone found")?;
                let config = device.default_input_config().map_err(|e| e.to_string())?;
                let rate = config.sample_rate().0;
                let channels = config.channels().max(1) as usize;
                let stream_config: cpal::StreamConfig = config.clone().into();
                let on_error = |e| log::warn!("dictation: microphone error: {}", e);
                let (b, l) = (buffer.clone(), thread_level.clone());
                let stream = match config.sample_format() {
                    cpal::SampleFormat::F32 => device.build_input_stream(&stream_config, move |d: &[f32], _: &_| push(&b, &l, channels, d.iter().copied()), on_error, None),
                    cpal::SampleFormat::I16 => device.build_input_stream(&stream_config, move |d: &[i16], _: &_| push(&b, &l, channels, d.iter().map(|s| *s as f32 / 32768.0)), on_error, None),
                    cpal::SampleFormat::I32 => device.build_input_stream(&stream_config, move |d: &[i32], _: &_| push(&b, &l, channels, d.iter().map(|s| *s as f32 / 2147483648.0)), on_error, None),
                    cpal::SampleFormat::U16 => device.build_input_stream(&stream_config, move |d: &[u16], _: &_| push(&b, &l, channels, d.iter().map(|s| (*s as f32 - 32768.0) / 32768.0)), on_error, None),
                    other => return Err(format!("Unsupported microphone format {:?}", other)),
                }
                .map_err(|e| e.to_string())?;
                stream.play().map_err(|e| e.to_string())?;
                Ok((stream, rate))
            })();
            let (stream, rate) = match opened {
                Ok(v) => {
                    let _ = ready.send(Ok(()));
                    v
                }
                Err(e) => {
                    let _ = ready.send(Err(e));
                    return (Vec::new(), 16_000);
                }
            };
            let started = Instant::now();
            while !thread_stop.load(Ordering::SeqCst) && started.elapsed() < MAX {
                std::thread::sleep(Duration::from_millis(25));
            }
            drop(stream);
            let samples = buffer.lock().map(|mut b| std::mem::take(&mut *b)).unwrap_or_default();
            (samples, rate)
        });
        match ready_rx.recv_timeout(Duration::from_secs(4)) {
            Ok(Ok(())) => Ok(Self { stop, level, thread: Some(thread) }),
            Ok(Err(e)) => Err(e),
            Err(_) => {
                stop.store(true, Ordering::SeqCst);
                Err("The microphone did not answer".into())
            }
        }
    }

    /// Loudness of the last buffer, 0..1.
    pub fn level(&self) -> f32 {
        f32::from_bits(self.level.load(Ordering::Relaxed))
    }

    /// True when the thread stopped by itself (time limit).
    pub fn ended(&self) -> bool {
        self.thread.as_ref().is_some_and(|t| t.is_finished())
    }

    /// Stops and returns the mono samples and their rate.
    pub fn finish(mut self) -> (Vec<f32>, u32) {
        self.stop.store(true, Ordering::SeqCst);
        self.thread.take().and_then(|t| t.join().ok()).unwrap_or((Vec::new(), 16_000))
    }
}

impl Drop for Capture {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
    }
}
