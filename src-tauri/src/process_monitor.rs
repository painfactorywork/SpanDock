use serde::Serialize;
use std::{
    sync::{Mutex, OnceLock},
    time::{Duration, Instant},
};

#[derive(Clone, Serialize)]
pub struct ProcessRow {
    name: String,
    pid: u32,
    cpu: f32,
    memory: u64,
}
#[derive(Clone, Serialize)]
pub struct ProcessSnapshot {
    cpu: Vec<ProcessRow>,
    ram: Vec<ProcessRow>,
}
pub(crate) fn sample() -> Result<ProcessSnapshot, String> {
    static SAMPLER: OnceLock<Mutex<(sysinfo::System, Instant, bool)>> = OnceLock::new();
    let mut sampler = SAMPLER
        .get_or_init(|| {
            Mutex::new((
                sysinfo::System::new_all(),
                Instant::now() - Duration::from_secs(10),
                false,
            ))
        })
        .lock()
        .map_err(|e| e.to_string())?;
    if sampler.1.elapsed() >= Duration::from_secs(2) {
        sampler.0.refresh_processes_specifics(
            sysinfo::ProcessesToUpdate::All,
            true,
            sysinfo::ProcessRefreshKind::new().with_cpu().with_memory(),
        );
        sampler.1 = Instant::now();
        if !sampler.2 {
            std::thread::sleep(Duration::from_millis(250));
            sampler.0.refresh_processes_specifics(
                sysinfo::ProcessesToUpdate::All,
                true,
                sysinfo::ProcessRefreshKind::new().with_cpu().with_memory(),
            );
            sampler.2 = true;
        }
    }
    let cores = sampler.0.cpus().len().max(1) as f32;
    let mut cpu: Vec<_> = sampler
        .0
        .processes()
        .iter()
        .map(|(pid, p)| ProcessRow {
            name: p.name().to_string_lossy().into_owned(),
            pid: pid.as_u32(),
            cpu: (p.cpu_usage() / cores).clamp(0.0, 100.0),
            memory: p.memory(),
        })
        .collect();
    let mut ram = cpu.clone();
    cpu.sort_by(|a, b| b.cpu.total_cmp(&a.cpu));
    ram.sort_by_key(|p| std::cmp::Reverse(p.memory));
    cpu.truncate(5);
    ram.truncate(5);
    Ok(ProcessSnapshot { cpu, ram })
}
#[cfg(target_os = "macos")]
#[tauri::command]
pub async fn get_top_processes() -> Result<ProcessSnapshot, String> {
    tauri::async_runtime::spawn_blocking(sample)
        .await
        .map_err(|error| error.to_string())?
}
