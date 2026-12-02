//! Fork: puts the dictated text where the cursor is: clipboard + Ctrl+V, then gives the old
//! clipboard text back. Windows only.

#[cfg(windows)]
mod win {
    use std::time::{Duration, Instant};
    use windows_sys::Win32::System::DataExchange::{CloseClipboard, EmptyClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard, SetClipboardData};
    use windows_sys::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalUnlock, GMEM_MOVEABLE};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, VK_CONTROL, VK_LWIN, VK_MENU, VK_RWIN, VK_SHIFT,
    };

    const CF_UNICODETEXT: u32 = 13;
    const VK_V: u16 = 0x56;

    struct Open;
    impl Open {
        fn new() -> Option<Self> {
            for _ in 0..20 {
                if unsafe { OpenClipboard(std::ptr::null_mut()) } != 0 {
                    return Some(Open);
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            None
        }
    }
    impl Drop for Open {
        fn drop(&mut self) {
            unsafe { CloseClipboard() };
        }
    }

    pub fn get_text() -> Option<String> {
        let _open = Open::new()?;
        unsafe {
            if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
                return None;
            }
            let handle = GetClipboardData(CF_UNICODETEXT);
            if handle.is_null() {
                return None;
            }
            let ptr = GlobalLock(handle) as *const u16;
            if ptr.is_null() {
                return None;
            }
            let mut len = 0;
            while *ptr.add(len) != 0 {
                len += 1;
            }
            let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
            GlobalUnlock(handle);
            Some(text)
        }
    }

    pub fn set_text(text: &str) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        let _open = Open::new().ok_or("The clipboard is busy")?;
        unsafe {
            EmptyClipboard();
            let memory = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2);
            if memory.is_null() {
                return Err("Out of memory".into());
            }
            let ptr = GlobalLock(memory) as *mut u16;
            if ptr.is_null() {
                return Err("Cannot lock the clipboard memory".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), ptr, wide.len());
            GlobalUnlock(memory);
            if SetClipboardData(CF_UNICODETEXT, memory).is_null() {
                return Err("Cannot write the clipboard".into());
            }
        }
        Ok(())
    }

    fn key(vk: u16, up: bool) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 { ki: KEYBDINPUT { wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } },
        }
    }

    fn down(vk: u16) -> bool {
        unsafe { GetAsyncKeyState(vk as i32) as u16 & 0x8000 != 0 }
    }

    /// Waits (a little) until the user lets go of the shortcut keys, so Ctrl+V is not Ctrl+Alt+V.
    pub fn wait_keys_up() {
        let started = Instant::now();
        while started.elapsed() < Duration::from_millis(1500) && [VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN, VK_CONTROL].iter().any(|k| down(*k)) {
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    pub fn ctrl_v() {
        let mut inputs = Vec::new();
        for k in [VK_MENU, VK_SHIFT, VK_LWIN, VK_RWIN] {
            if down(k) {
                inputs.push(key(k, true)); // still held: release it for the paste
            }
        }
        inputs.extend([key(VK_CONTROL, false), key(VK_V, false), key(VK_V, true), key(VK_CONTROL, true)]);
        unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    }
}

/// Pastes `text` at the cursor. With `restore`, the previous clipboard text comes back after.
pub fn paste(text: &str, restore: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        win::wait_keys_up();
        let previous = if restore { win::get_text() } else { None };
        win::set_text(text)?;
        std::thread::sleep(std::time::Duration::from_millis(40));
        win::ctrl_v();
        if let Some(previous) = previous {
            let text = text.to_string();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(700));
                if win::get_text().as_deref() == Some(text.as_str()) {
                    let _ = win::set_text(&previous);
                }
            });
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (text, restore);
        Err("Dictation paste is available on Windows only".into())
    }
}
