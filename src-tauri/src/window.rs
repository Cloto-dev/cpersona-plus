//! Making the app's window. tauri.conf.json describes it and leaves making it to
//! [`open`] (`create: false`), as one value has to be measured first: how far down
//! macOS's three window buttons go. They sit in the title bar the page draws, and the
//! room macOS leaves around them, and their size, differ between its versions.

use tauri::WebviewWindowBuilder;

/// The height of the title bar the page draws: `.tb` in src/styles/prototype.css.
#[cfg(any(target_os = "macos", test))]
const BAR: f64 = 36.0;

/// The `y` of `trafficLightPosition` that puts the buttons' centre on the bar's, for
/// buttons of `height` that macOS keeps `below` above the bottom of their own bar. That
/// bar is made as high as a button and `y` together, so `y` counts to the button's centre
/// only once `below` and half a button are allowed for.
#[cfg(any(target_os = "macos", test))]
fn centred(height: f64, below: f64) -> f64 {
    BAR / 2.0 - height / 2.0 + below
}

/// That `y` on this computer, read off a window that is never shown.
#[cfg(target_os = "macos")]
fn buttons_y() -> Option<f64> {
    use objc2::{MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{NSBackingStoreType, NSWindow, NSWindowButton, NSWindowStyleMask};
    use objc2_foundation::{NSPoint, NSRect, NSSize};

    let main = MainThreadMarker::new()?;
    let rect = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(400.0, 300.0));
    let style = NSWindowStyleMask::Titled | NSWindowStyleMask::Closable;
    // SAFETY: on the main thread. The window is not closed, which is what would release
    // it a second time.
    let probe = unsafe {
        NSWindow::initWithContentRect_styleMask_backing_defer(
            NSWindow::alloc(main),
            rect,
            style,
            NSBackingStoreType::Buffered,
            true,
        )
    };
    let button = probe.standardWindowButton(NSWindowButton::CloseButton)?;
    let frame = button.frame();
    Some(centred(frame.size.height, frame.origin.y))
}

/// Makes the window, hidden as tauri.conf.json has it.
pub fn open(app: &tauri::App) -> tauri::Result<()> {
    for config in &app.config().app.windows {
        #[allow(unused_mut)]
        let mut config = config.clone();
        #[cfg(target_os = "macos")]
        if let (Some(at), Some(y)) = (config.traffic_light_position.as_mut(), buttons_y()) {
            at.y = y;
        }
        WebviewWindowBuilder::from_config(app, &config)?.build()?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_buttons_are_centred_on_the_bar_the_page_draws() {
        // As tao places them: their bar is a button and `y` high, from the window's top.
        let centre = |height: f64, below: f64| {
            let bar = height + centred(height, below);
            bar - below - height / 2.0
        };
        // Measured on macOS 27: 14 high, 9 above the bottom.
        assert_eq!(centred(14.0, 9.0), 20.0);
        for (height, below) in [(14.0, 9.0), (16.0, 6.0), (14.0, 7.0)] {
            assert_eq!(centre(height, below), 18.0);
        }
    }

    #[test]
    fn the_bar_is_as_high_as_the_page_draws_it() {
        let css = include_str!("../../src/styles/prototype.css");
        assert!(css.contains(&format!(".tb{{height:{BAR}px;")));
    }

    #[test]
    fn the_window_is_left_to_this_file_to_make() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let windows = config["app"]["windows"].as_array().unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0]["create"], false);
    }
}
