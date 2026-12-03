//! Fork: proxy for the updater. Windows here gives its proxy only through a PAC script
//! (wpad.dat), which the updater's HTTP client cannot read, so it went direct and timed out.
//! The updater uses the proxy Meetily already runs Claude Code with (settings or `.env`).

use tauri::{AppHandle, Runtime};

/// The HTTPS proxy of a proxy environment, if any.
fn update_proxy(env: &[(String, String)]) -> Option<String> {
    env.iter().find(|(key, _)| key == "HTTPS_PROXY").map(|(_, value)| value.trim().to_string()).filter(|value| !value.is_empty())
}

#[tauri::command]
pub async fn fork_update_proxy<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    update_proxy(&crate::notion_agent::claude_env(&app))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect()
    }

    #[test]
    fn takes_the_https_proxy() {
        assert_eq!(update_proxy(&env(&[("https_proxy", "http://x:1"), ("HTTPS_PROXY", "http://127.0.0.1:9876")])).as_deref(), Some("http://127.0.0.1:9876"));
    }

    #[test]
    fn no_proxy_configured() {
        assert_eq!(update_proxy(&[]), None);
        assert_eq!(update_proxy(&env(&[("HTTPS_PROXY", " ")])), None);
    }
}
