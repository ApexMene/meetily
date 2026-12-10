//! Fork: the Windows reader for Smart audio. A hidden PowerShell child finds the microphone
//! button of the Teams call window with UI Automation and prints its name 4 times a second
//! (`logic::parse_line`). A separate process means a hung UI Automation call can never block
//! Meetily: the reader stops answering, the circuit breaker opens, the microphone is recorded.
//!
//! The button is found by its id (`microphone-button`, new Teams) or, failing that, by a Button
//! whose name looks like Mute/Unmute/Disattiva audio/Riattiva audio. Once found it is kept and
//! only its name is read again; a new search runs at most every 2 seconds.

use super::logic::Reader;
use std::time::Duration;

#[cfg(windows)]
mod imp {
    use super::*;
    use std::io::{BufRead, BufReader};
    use std::os::windows::process::CommandExt;
    use std::process::{Child, Command, Stdio};
    use std::sync::mpsc::{self, Receiver, RecvTimeoutError};

    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
$ae = [System.Windows.Automation.AutomationElement]
$root = $ae::RootElement
$scope = [System.Windows.Automation.TreeScope]
$idCond = New-Object System.Windows.Automation.PropertyCondition($ae::AutomationIdProperty, 'microphone-button')
$btnCond = New-Object System.Windows.Automation.PropertyCondition($ae::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
$rx = [regex]'(?i)^\s*(un)?mute\b|^\s*(dis|ri)?attiva\s+(l''audio|audio|il\s+microfono|microfono)'
$btn = $null
$nextSearch = Get-Date
while ($true) {
  try {
    $name = $null
    if ($btn -ne $null) { try { $name = $btn.Current.Name } catch { $btn = $null } }
    if ($btn -eq $null -and (Get-Date) -ge $nextSearch) {
      $nextSearch = (Get-Date).AddSeconds(2)
      $procs = @(Get-Process -Name 'ms-teams','Teams' -ErrorAction SilentlyContinue)
      if ($procs.Count -eq 0) { [Console]::Out.WriteLine("X"); Start-Sleep -Milliseconds 1000; continue }
      foreach ($p in $procs) {
        $pc = New-Object System.Windows.Automation.PropertyCondition($ae::ProcessIdProperty, $p.Id)
        foreach ($win in $root.FindAll($scope::Children, $pc)) {
          $b = $win.FindFirst($scope::Descendants, $idCond)
          if ($b -eq $null) {
            foreach ($c in $win.FindAll($scope::Descendants, $btnCond)) { if ($rx.IsMatch($c.Current.Name)) { $b = $c; break } }
          }
          if ($b -ne $null) { $btn = $b; break }
        }
        if ($btn -ne $null) { break }
      }
      if ($btn -ne $null) { $name = $btn.Current.Name }
    }
    if ($name) { [Console]::Out.WriteLine("B`t" + ($name -replace '[\r\n\t]', ' ')) } else { [Console]::Out.WriteLine("N") }
  } catch { $btn = $null; [Console]::Out.WriteLine("E") }
  Start-Sleep -Milliseconds 250
}
"#;

    pub struct Powershell {
        child: Child,
        lines: Receiver<String>,
        script: std::path::PathBuf,
    }

    impl Powershell {
        pub fn start() -> Result<Self, String> {
            let script = std::env::temp_dir().join(format!("meetily-smart-audio-{}.ps1", std::process::id()));
            std::fs::write(&script, SCRIPT).map_err(|e| e.to_string())?;
            let mut child = Command::new("powershell.exe")
                .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File"])
                .arg(&script)
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::null())
                .creation_flags(CREATE_NO_WINDOW)
                .spawn()
                .map_err(|e| format!("cannot start PowerShell: {}", e))?;
            let Some(stdout) = child.stdout.take() else {
                let _ = child.kill();
                return Err("no output pipe".into());
            };
            let (sender, lines) = mpsc::channel();
            std::thread::spawn(move || {
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    if sender.send(line).is_err() {
                        break;
                    }
                }
            });
            Ok(Self { child, lines, script })
        }
    }

    impl Reader for Powershell {
        fn next_line(&mut self, timeout: Duration) -> Result<String, String> {
            match self.lines.recv_timeout(timeout) {
                Ok(line) => Ok(line),
                Err(RecvTimeoutError::Timeout) => Err("no answer in time".into()),
                Err(RecvTimeoutError::Disconnected) => Err("reader exited".into()),
            }
        }
    }

    impl Drop for Powershell {
        fn drop(&mut self) {
            let _ = self.child.kill();
            let _ = self.child.wait();
            let _ = std::fs::remove_file(&self.script);
        }
    }
}

/// Starts the reader, or says why it cannot run.
pub fn open() -> Result<Box<dyn Reader + Send>, String> {
    #[cfg(windows)]
    {
        imp::Powershell::start().map(|reader| Box::new(reader) as Box<dyn Reader + Send>)
    }
    #[cfg(not(windows))]
    {
        let _ = Duration::from_secs(0);
        Err("Smart audio is Windows only".into())
    }
}
