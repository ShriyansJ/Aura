//! What AURA itself costs this PC: its own process and the WebView2 ones it started. Only measures when asked.

use crate::monitors::wide;
use crate::store::Res;
use serde::Serialize;
use std::collections::HashSet;
use std::time::Duration;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{CloseHandle, HANDLE};
use windows::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};
use windows::Win32::System::Diagnostics::ToolHelp::*;
use windows::Win32::System::Performance::*;
use windows::Win32::System::ProcessStatus::*;
use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
use windows::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};
use windows::Win32::System::WindowsProgramming::QueryProcessCycleTime;

#[derive(Serialize, Debug)]
pub struct Cost {
    /// Percent of one processor core, and of all of them.
    core: f64,
    pc: f64,
    /// Percent of the graphics card's busiest part, when Windows says.
    graphics: Option<f64>,
    /// Bytes only AURA uses.
    memory: u64,
    processes: usize,
}

#[derive(Serialize, Debug)]
pub struct Machine {
    processor: String,
    cores: usize,
    memory: u64,
    hz: u32,
}

/// AURA's own process and everything below it.
fn family() -> HashSet<u32> {
    let mut links = vec![];
    unsafe {
        if let Ok(s) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) {
            let mut e = PROCESSENTRY32W { dwSize: size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(s, &mut e).is_ok();
            while more {
                links.push((e.th32ProcessID, e.th32ParentProcessID));
                more = Process32NextW(s, &mut e).is_ok();
            }
            let _ = CloseHandle(s);
        }
    }
    let mut out = HashSet::from([std::process::id()]);
    loop {
        let n = out.len();
        out.extend(links.iter().filter(|(_, p)| out.contains(p)).map(|(c, _)| *c).collect::<Vec<_>>());
        if out.len() == n {
            return out;
        }
    }
}

struct Process(HANDLE);
impl Process {
    fn open(id: u32) -> Option<Self> {
        unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, id) }.ok().map(Process)
    }
    /// Processor cycles so far. Times come in steps of 16 ms, far too coarse for work that takes one or two.
    fn cycles(&self) -> u64 {
        let mut n = 0;
        unsafe { QueryProcessCycleTime(self.0, &mut n) }.map_or(0, |_| n)
    }
    fn memory(&self) -> u64 {
        let mut m = PROCESS_MEMORY_COUNTERS_EX2 { cb: size_of::<PROCESS_MEMORY_COUNTERS_EX2>() as u32, ..Default::default() };
        let ok = unsafe { GetProcessMemoryInfo(self.0, &mut m as *mut _ as *mut _, m.cb) };
        ok.map_or(0, |_| m.PrivateWorkingSetSize as u64)
    }
}
impl Drop for Process {
    fn drop(&mut self) {
        unsafe { let _ = CloseHandle(self.0); }
    }
}

/// Windows' own count of graphics use, which comes per process and part of the card.
struct Graphics(PDH_HQUERY, PDH_HCOUNTER);
impl Graphics {
    fn open() -> Option<Self> {
        let path = wide(r"\GPU Engine(*)\Utilization Percentage");
        let (mut q, mut c) = Default::default();
        unsafe {
            if PdhOpenQueryW(PCWSTR::null(), 0, &mut q) != 0 {
                return None;
            }
            let g = Graphics(q, c);
            if PdhAddEnglishCounterW(q, PCWSTR(path.as_ptr()), 0, &mut c) != 0 || PdhCollectQueryData(q) != 0 {
                return None;
            }
            let out = Graphics(q, c);
            std::mem::forget(g);
            Some(out)
        }
    }
    fn read(&self, ids: &HashSet<u32>) -> Option<f64> {
        unsafe {
            if PdhCollectQueryData(self.0) != 0 {
                return None;
            }
            let (mut size, mut n) = (0u32, 0u32);
            PdhGetFormattedCounterArrayW(self.1, PDH_FMT_DOUBLE, &mut size, &mut n, None);
            if size == 0 {
                return None;
            }
            // The strings follow the items in the same buffer, so it is sized in bytes and aligned for the items.
            let mut buf = vec![PDH_FMT_COUNTERVALUE_ITEM_W::default(); size as usize / size_of::<PDH_FMT_COUNTERVALUE_ITEM_W>() + 1];
            if PdhGetFormattedCounterArrayW(self.1, PDH_FMT_DOUBLE, &mut size, &mut n, Some(buf.as_mut_ptr())) != 0 {
                return None;
            }
            let mut by = std::collections::HashMap::<String, f64>::new();
            for i in &buf[..n as usize] {
                // pid_7488_luid_0x0_0x1234_phys_0_eng_0_engtype_3D
                let name = i.szName.to_string().unwrap_or_default();
                let id = name.strip_prefix("pid_").and_then(|r| r.split('_').next()).and_then(|p| p.parse().ok());
                if id.is_some_and(|p| ids.contains(&p)) {
                    *by.entry(name.split("_luid_").nth(1).unwrap_or_default().into()).or_default() += i.FmtValue.Anonymous.doubleValue;
                }
            }
            Some(by.into_values().fold(0.0, f64::max))
        }
    }
}
impl Drop for Graphics {
    fn drop(&mut self) {
        unsafe { PdhCloseQuery(self.0); }
    }
}

pub fn measure(period: Duration) -> Cost {
    let ids = family();
    let all: Vec<Process> = ids.iter().filter_map(|i| Process::open(*i)).collect();
    let gpu = Graphics::open();
    // The same steady counter Windows charges processes by, so it also says how many one core had in that time.
    let clock = || unsafe { std::arch::x86_64::_rdtsc() };
    let (began, before) = (clock(), all.iter().map(Process::cycles).collect::<Vec<_>>());
    std::thread::sleep(period);
    let used: u64 = all.iter().zip(before).map(|(p, b)| p.cycles().saturating_sub(b)).sum();
    let core = used as f64 / (clock() - began) as f64 * 100.0;
    let cores = std::thread::available_parallelism().map_or(1, |n| n.get());
    Cost { core, pc: core / cores as f64, graphics: gpu.and_then(|g| g.read(&ids)), memory: all.iter().map(Process::memory).sum(), processes: all.len() }
}

#[tauri::command(async)]
pub fn speed_measure(seconds: f64) -> Res<Cost> {
    Ok(measure(Duration::from_secs_f64(seconds.clamp(0.5, 20.0))))
}

#[tauri::command(async)]
pub fn speed_machine() -> Machine {
    let mut mem = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
    let mut mode = DEVMODEW { dmSize: size_of::<DEVMODEW>() as u16, ..Default::default() };
    unsafe {
        let _ = GlobalMemoryStatusEx(&mut mem);
        let _ = EnumDisplaySettingsW(PCWSTR::null(), ENUM_CURRENT_SETTINGS, &mut mode);
    }
    let name = crate::system::machine_text(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0", "ProcessorNameString").unwrap_or_default();
    Machine { processor: name.split_whitespace().collect::<Vec<_>>().join(" "), cores: std::thread::available_parallelism().map_or(1, |n| n.get()), memory: mem.ullTotalPhys, hz: mode.dmDisplayFrequency }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn notices_work_being_done() {
        let quiet = measure(Duration::from_millis(400));
        let stop = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let s = stop.clone();
        let t = std::thread::spawn(move || while !s.load(std::sync::atomic::Ordering::Relaxed) { std::hint::spin_loop() });
        let busy = measure(Duration::from_millis(600));
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
        t.join().unwrap();
        assert!(busy.core > 40.0 && busy.core < 400.0, "{quiet:?} {busy:?}");
        assert!(busy.memory > 100_000 && busy.processes >= 1 && busy.pc <= busy.core);
    }
}
