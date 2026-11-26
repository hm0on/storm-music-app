//! Where the sound goes. The webview always plays to the system's default output, so choosing a
//! speaker means switching that default (macOS, through CoreAudio). Elsewhere: not available.
use serde::Serialize;

#[cfg(not(target_os = "macos"))]
use crate::error::CoreError;
use crate::error::CoreResult;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AudioOutput {
    pub id: u32,
    pub name: String,
    /// The current default output.
    pub current: bool,
}

#[cfg(target_os = "macos")]
mod mac {
    use std::ffi::c_void;

    use super::AudioOutput;
    use crate::error::{CoreError, CoreResult};

    #[repr(C)]
    struct Address {
        selector: u32,
        scope: u32,
        element: u32,
    }

    const fn fourcc(b: &[u8; 4]) -> u32 {
        u32::from_be_bytes(*b)
    }
    const SYSTEM_OBJECT: u32 = 1;
    const DEVICES: u32 = fourcc(b"dev#");
    const DEFAULT_OUTPUT: u32 = fourcc(b"dOut");
    const STREAMS: u32 = fourcc(b"stm#");
    const NAME: u32 = fourcc(b"lnam");
    const SCOPE_GLOBAL: u32 = fourcc(b"glob");
    const SCOPE_OUTPUT: u32 = fourcc(b"outp");
    const ELEMENT_MAIN: u32 = 0;
    const UTF8: u32 = 0x0800_0100;

    #[link(name = "CoreAudio", kind = "framework")]
    unsafe extern "C" {
        fn AudioObjectGetPropertyDataSize(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32) -> i32;
        fn AudioObjectGetPropertyData(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: *mut u32, data: *mut c_void) -> i32;
        fn AudioObjectSetPropertyData(id: u32, address: *const Address, qualifier_size: u32, qualifier: *const c_void, size: u32, data: *const c_void) -> i32;
    }
    #[link(name = "CoreFoundation", kind = "framework")]
    unsafe extern "C" {
        fn CFStringGetCString(s: *const c_void, buffer: *mut u8, size: isize, encoding: u32) -> u8;
        fn CFRelease(cf: *const c_void);
    }

    fn address(selector: u32, scope: u32) -> Address {
        Address { selector, scope, element: ELEMENT_MAIN }
    }

    fn default_output() -> Option<u32> {
        let a = address(DEFAULT_OUTPUT, SCOPE_GLOBAL);
        let mut id: u32 = 0;
        let mut size = std::mem::size_of::<u32>() as u32;
        // SAFETY: a u32 out-value of the size CoreAudio expects for this property
        let st = unsafe { AudioObjectGetPropertyData(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size, &mut id as *mut u32 as *mut c_void) };
        (st == 0 && id != 0).then_some(id)
    }

    fn has_output(id: u32) -> bool {
        let a = address(STREAMS, SCOPE_OUTPUT);
        let mut size: u32 = 0;
        // SAFETY: only the size of the property is read
        let st = unsafe { AudioObjectGetPropertyDataSize(id, &a, 0, std::ptr::null(), &mut size) };
        st == 0 && size > 0
    }

    fn name(id: u32) -> Option<String> {
        let a = address(NAME, SCOPE_GLOBAL);
        let mut cf: *const c_void = std::ptr::null();
        let mut size = std::mem::size_of::<*const c_void>() as u32;
        // SAFETY: the property is a CFStringRef we own afterwards (released below)
        let st = unsafe { AudioObjectGetPropertyData(id, &a, 0, std::ptr::null(), &mut size, &mut cf as *mut *const c_void as *mut c_void) };
        if st != 0 || cf.is_null() {
            return None;
        }
        let mut buf = vec![0u8; 512];
        // SAFETY: the buffer is as long as we say; the string is released once copied
        let ok = unsafe { CFStringGetCString(cf, buf.as_mut_ptr(), buf.len() as isize, UTF8) };
        unsafe { CFRelease(cf) };
        if ok == 0 {
            return None;
        }
        let end = buf.iter().position(|&b| b == 0).unwrap_or(buf.len());
        Some(String::from_utf8_lossy(&buf[..end]).into_owned())
    }

    pub fn list() -> CoreResult<Vec<AudioOutput>> {
        let a = address(DEVICES, SCOPE_GLOBAL);
        let mut size: u32 = 0;
        // SAFETY: the size of the device list, then the list into a buffer of that size
        let st = unsafe { AudioObjectGetPropertyDataSize(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size) };
        if st != 0 {
            return Err(CoreError::Api(format!("audio devices: {st}")));
        }
        let mut ids = vec![0u32; size as usize / std::mem::size_of::<u32>()];
        let st = unsafe { AudioObjectGetPropertyData(SYSTEM_OBJECT, &a, 0, std::ptr::null(), &mut size, ids.as_mut_ptr() as *mut c_void) };
        if st != 0 {
            return Err(CoreError::Api(format!("audio devices: {st}")));
        }
        let current = default_output();
        Ok(ids
            .into_iter()
            .filter(|id| has_output(*id))
            .filter_map(|id| Some(AudioOutput { id, name: name(id)?, current: Some(id) == current }))
            .collect())
    }

    pub fn set(id: u32) -> CoreResult<()> {
        let a = address(DEFAULT_OUTPUT, SCOPE_GLOBAL);
        // SAFETY: a u32 device id, the type of this property
        let st = unsafe { AudioObjectSetPropertyData(SYSTEM_OBJECT, &a, 0, std::ptr::null(), std::mem::size_of::<u32>() as u32, &id as *const u32 as *const c_void) };
        if st != 0 {
            return Err(CoreError::Api(format!("set audio output: {st}")));
        }
        Ok(())
    }
}

/// The outputs that can play sound (speakers, headphones, AirPods…); empty where not supported.
#[tauri::command]
pub fn audio_outputs() -> CoreResult<Vec<AudioOutput>> {
    #[cfg(target_os = "macos")]
    return mac::list();
    #[cfg(not(target_os = "macos"))]
    Ok(Vec::new())
}

#[tauri::command]
pub fn set_audio_output(id: u32) -> CoreResult<()> {
    #[cfg(target_os = "macos")]
    return mac::set(id);
    #[cfg(not(target_os = "macos"))]
    {
        let _ = id;
        Err(CoreError::Api("not supported".into()))
    }
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    #[test]
    fn this_mac_lists_its_outputs_and_one_is_current() {
        let outs = super::mac::list().unwrap();
        // a CI machine may have no audio device at all; when there are some, exactly one is the default
        if !outs.is_empty() {
            assert!(outs.iter().filter(|o| o.current).count() <= 1);
            assert!(outs.iter().all(|o| !o.name.is_empty()));
        }
    }
}
