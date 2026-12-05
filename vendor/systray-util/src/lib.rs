mod error;
mod systray;
mod tray_spy;
mod util;

pub use error::*;
pub use systray::*;
pub use tray_spy::with_native_taskbar;
pub(crate) use tray_spy::*;
pub(crate) use util::*;

pub type Result<T> = std::result::Result<T, Error>;

/// Convert a caller-owned shell icon; ownership remains with the caller.
pub fn icon_png(handle: isize) -> Result<Vec<u8>> {
  let image = Util::icon_to_image(handle)?;
  let mut bytes = std::io::Cursor::new(Vec::new());
  image.write_to(&mut bytes, image::ImageFormat::Png).map_err(|_| Error::IconConversionFailed)?;
  Ok(bytes.into_inner())
}
