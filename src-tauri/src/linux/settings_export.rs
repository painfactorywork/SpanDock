use gtk::prelude::{FileChooserExt, NativeDialogExt};

#[tauri::command]
pub async fn save_settings_export(
    window: tauri::WebviewWindow,
    payload: serde_json::Value,
) -> Result<Option<String>, String> {
    if window.label() != "settings" {
        return Err("設定画面から書き出してください。".into());
    }
    if payload["format"] != "dualdock-settings" || payload["version"] != 1 {
        return Err("設定ファイルの形式が正しくありません。".into());
    }
    let data = serde_json::to_vec_pretty(&payload).map_err(|error| error.to_string())?;
    if data.len() > 1024 * 1024 {
        return Err("設定ファイルは1 MB以内にしてください。".into());
    }
    let (sender, receiver) = tokio::sync::oneshot::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            let result = owner
                .gtk_window()
                .map_err(|error| error.to_string())
                .map(|parent| {
                    let dialog = gtk::FileChooserNative::new(
                        Some("SpanDock設定を書き出す"),
                        Some(&parent),
                        gtk::FileChooserAction::Save,
                        Some("保存"),
                        Some("キャンセル"),
                    );
                    dialog.set_current_name("SpanDock-settings.json");
                    dialog.set_do_overwrite_confirmation(true);
                    let path = if dialog.run() == gtk::ResponseType::Accept {
                        dialog.filename()
                    } else {
                        None
                    };
                    dialog.destroy();
                    path
                });
            let _ = sender.send(result);
        })
        .map_err(|error| error.to_string())?;
    let Some(path) = receiver.await.map_err(|error| error.to_string())?? else {
        return Ok(None);
    };
    tauri::async_runtime::spawn_blocking(move || {
        crate::usage_integration::write_atomic(&path, &data).map_err(|error| error.to_string())?;
        Ok(Some(path.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|error| error.to_string())?
}
