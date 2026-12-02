//! Fork: editing saved meetings. [`merge`] joins several meetings into a new one; [`trim`]
//! removes parts of a meeting (greetings, off-topic talk) from the transcript and the audio;
//! [`append`] continues an existing meeting by appending a new recording's transcript and audio.

pub mod append;
pub mod merge;
pub mod text; // Fork: edit one line (text, speaker)
pub mod trim;
