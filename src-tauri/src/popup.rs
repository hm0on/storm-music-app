//! Sign-in pop-ups on iOS. "Continue with Google / Apple" on SoundCloud's page open a pop-up
//! (`window.open`) that reports back to the page; a WKWebView only opens one if its UI delegate
//! makes it, and Tauri has no second window on the phone. While the SoundCloud sign-in runs,
//! this delegate opens each pop-up as a sheet over the player, sharing the page's web
//! configuration (so `window.opener` works), and closes the sheet when the pop-up closes itself.
use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::runtime::{AnyClass, AnyObject, NSObject};
use objc2::{define_class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};

define_class!(
    #[unsafe(super(NSObject))]
    #[thread_kind = MainThreadOnly]
    #[name = "StormPopupDelegate"]
    struct PopupDelegate;

    impl PopupDelegate {
        #[unsafe(method(webView:createWebViewWithConfiguration:forNavigationAction:windowFeatures:))]
        fn create(&self, opener: *mut AnyObject, config: *mut AnyObject, _action: *mut AnyObject, _features: *mut AnyObject) -> *mut AnyObject {
            // SAFETY: WebKit calls this on the main thread with live objects
            unsafe { open_sheet(self, opener, config) }
        }

        #[unsafe(method(webViewDidClose:))]
        fn did_close(&self, webview: *mut AnyObject) {
            close_sheet(webview);
        }
    }
);

struct Sheet {
    webview: Retained<AnyObject>,
    controller: Retained<AnyObject>,
}

thread_local! {
    /// The delegate while a sign-in runs, and the delegate it replaced (put back afterwards).
    static INSTALLED: RefCell<Option<(Retained<PopupDelegate>, Option<Retained<AnyObject>>)>> = const { RefCell::new(None) };
    static SHEETS: RefCell<Vec<Sheet>> = const { RefCell::new(Vec::new()) };
}

unsafe fn open_sheet(delegate: &PopupDelegate, opener: *mut AnyObject, config: *mut AnyObject) -> *mut AnyObject {
    let Some(wk) = AnyClass::get(c"WKWebView") else { return std::ptr::null_mut() };
    let Some(vc_class) = AnyClass::get(c"UIViewController") else { return std::ptr::null_mut() };
    let zero = CGRect { origin: CGPoint { x: 0.0, y: 0.0 }, size: CGSize { width: 0.0, height: 0.0 } };
    unsafe {
        let popup: Option<Retained<AnyObject>> = msg_send![msg_send![wk, alloc], initWithFrame: zero, configuration: config];
        let Some(popup) = popup else { return std::ptr::null_mut() };
        // the same face as the page (a Safari user agent: Google refuses embedded browsers)
        let ua: *mut AnyObject = msg_send![opener, customUserAgent];
        let _: () = msg_send![&*popup, setCustomUserAgent: ua];
        let _: () = msg_send![&*popup, setUIDelegate: delegate];
        let controller: Retained<AnyObject> = msg_send![vc_class, new];
        let _: () = msg_send![&*controller, setView: &*popup];
        // present over whatever is on top
        let window: *mut AnyObject = msg_send![opener, window];
        if window.is_null() {
            return std::ptr::null_mut();
        }
        let mut top: *mut AnyObject = msg_send![window, rootViewController];
        loop {
            if top.is_null() {
                return std::ptr::null_mut();
            }
            let next: *mut AnyObject = msg_send![top, presentedViewController];
            if next.is_null() {
                break;
            }
            top = next;
        }
        let _: () = msg_send![top, presentViewController: &*controller, animated: true, completion: std::ptr::null::<AnyObject>()];
        let raw = Retained::as_ptr(&popup) as *mut AnyObject;
        SHEETS.with(|s| {
            let mut s = s.borrow_mut();
            // sheets swiped away are gone from the screen: let them go
            s.retain(|x| {
                let by: *mut AnyObject = msg_send![&*x.controller, presentingViewController];
                !by.is_null()
            });
            s.push(Sheet { webview: popup, controller });
        });
        raw
    }
}

fn close_sheet(webview: *mut AnyObject) {
    let sheet = SHEETS.with(|s| {
        let mut s = s.borrow_mut();
        let i = s.iter().position(|x| Retained::as_ptr(&x.webview) as *mut AnyObject == webview)?;
        Some(s.remove(i))
    });
    if let Some(sheet) = sheet {
        // SAFETY: a view controller we presented, on the main thread
        unsafe {
            let _: () = msg_send![&*sheet.controller, dismissViewControllerAnimated: true, completion: std::ptr::null::<AnyObject>()];
        }
    }
}

/// While SoundCloud's sign-in runs in the player: let its pop-ups open (`on`), or put the
/// player's own delegate back and close any sheet left open (`off`).
pub fn allow_popups(webview: &tauri::WebviewWindow, on: bool) {
    let _ = webview.with_webview(move |pw| {
        let Some(mtm) = MainThreadMarker::new() else { return };
        let wk = pw.inner() as *mut AnyObject;
        if wk.is_null() {
            return;
        }
        // SAFETY: the live WKWebView of the main window, on the main thread
        unsafe {
            if on {
                if INSTALLED.with(|i| i.borrow().is_some()) {
                    return;
                }
                let old: Option<Retained<AnyObject>> = msg_send![wk, UIDelegate];
                let delegate: Retained<PopupDelegate> = msg_send![PopupDelegate::alloc(mtm), init];
                let _: () = msg_send![wk, setUIDelegate: &*delegate];
                INSTALLED.with(|i| *i.borrow_mut() = Some((delegate, old)));
            } else {
                if let Some((_, old)) = INSTALLED.with(|i| i.borrow_mut().take()) {
                    let old_ptr = old.as_ref().map_or(std::ptr::null(), |o| Retained::as_ptr(o));
                    let _: () = msg_send![wk, setUIDelegate: old_ptr];
                }
                for sheet in SHEETS.with(|s| std::mem::take(&mut *s.borrow_mut())) {
                    let _: () = msg_send![&*sheet.controller, dismissViewControllerAnimated: false, completion: std::ptr::null::<AnyObject>()];
                }
            }
        }
    });
}
