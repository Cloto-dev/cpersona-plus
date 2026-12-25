//! How much memory a program uses, by the number the system's own monitor has for it, so
//! that the process screen does not say another one than the user finds there.

/// The memory of the program `pid` in bytes. None where the system does not say.
pub fn of(pid: u32) -> Option<u64> {
    read(pid).filter(|bytes| *bytes > 0)
}

/// Its physical footprint, which the Activity Monitor shows as its memory.
#[cfg(target_os = "macos")]
fn read(pid: u32) -> Option<u64> {
    let mut usage = std::mem::MaybeUninit::<libc::rusage_info_v0>::zeroed();
    let pid = pid.try_into().ok()?;
    // SAFETY: the buffer is one of the kind that is asked for, all of whose values are
    // numbers, and it lives until the call returns.
    unsafe {
        let asked = libc::proc_pid_rusage(pid, libc::RUSAGE_INFO_V0, usage.as_mut_ptr().cast());
        (asked == 0).then(|| usage.assume_init().ri_phys_footprint)
    }
}

/// Its share of what it holds, each page counted by how many programs share it. Where the
/// kernel does not tell that, all it holds.
#[cfg(target_os = "linux")]
fn read(pid: u32) -> Option<u64> {
    let told = |file: &str, field: &str| {
        let text = std::fs::read_to_string(format!("/proc/{pid}/{file}")).ok()?;
        kilobytes(&text, field)
    };
    told("smaps_rollup", "Pss").or_else(|| told("status", "VmRSS"))
}

/// The amount a file of `/proc` gives for `field`, on a line as `Pss:  1234 kB`, in bytes.
#[cfg(any(test, target_os = "linux"))]
fn kilobytes(text: &str, field: &str) -> Option<u64> {
    let of = |line: &str| {
        let mut words = line
            .strip_prefix(field)?
            .strip_prefix(':')?
            .split_whitespace();
        let amount: u64 = words.next()?.parse().ok()?;
        (words.next() == Some("kB")).then(|| amount.checked_mul(1024))?
    };
    text.lines().find_map(of)
}

/// Its private working set, which the Task Manager shows as its memory. A Windows 10 that
/// does not tell that has the whole working set taken, shared pages included.
#[cfg(windows)]
fn read(pid: u32) -> Option<u64> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS, PROCESS_MEMORY_COUNTERS_EX2,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    let mut all = PROCESS_MEMORY_COUNTERS_EX2::default();
    let mut few = PROCESS_MEMORY_COUNTERS::default();
    let (all_size, few_size) = (size_of_val(&all) as u32, size_of_val(&few) as u32);
    // SAFETY: each buffer is as large as is said with it and lives until the call returns,
    // and the handle is closed once.
    let bytes = unsafe {
        let program = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if program.is_null() {
            return None;
        }
        let bytes = if K32GetProcessMemoryInfo(program, (&raw mut all).cast(), all_size) != 0 {
            Some(all.PrivateWorkingSetSize)
        } else if K32GetProcessMemoryInfo(program, &raw mut few, few_size) != 0 {
            Some(few.WorkingSetSize)
        } else {
            None
        };
        CloseHandle(program);
        bytes
    };
    bytes.map(|bytes| bytes as u64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_amount_is_the_fields_own_and_in_bytes() {
        let rollup = "55d0-7ffc ---p 00000000 00:00 0    [rollup]\n\
             Rss:             1500 kB\nPss_Dirty:        900 kB\nPss:             1200 kB\n\
             Pss_Anon:         800 kB\n";
        assert_eq!(kilobytes(rollup, "Pss"), Some(1200 * 1024));
        assert_eq!(kilobytes(rollup, "Rss"), Some(1500 * 1024));
        assert_eq!(kilobytes(rollup, "VmRSS"), None);
        let status = "Name:\tpython3\nVmHWM:\t    2000 kB\nVmRSS:\t    1024 kB\n";
        assert_eq!(kilobytes(status, "VmRSS"), Some(1024 * 1024));
        for odd in ["Pss: 12", "Pss: kB", "Pss: 12 pages", "Pss:", ""] {
            assert_eq!(kilobytes(odd, "Pss"), None, "{odd}");
        }
    }

    #[test]
    fn this_programs_memory_grows_with_what_it_holds() {
        const HELD: usize = 64 * 1024 * 1024;
        let before = of(std::process::id()).expect("the system tells of this program");
        // Each page is written to, as one that is not takes no memory.
        let held = std::hint::black_box(vec![1u8; HELD]);
        let after = of(std::process::id()).unwrap();
        // The other tests of this program take and give back memory meanwhile.
        assert!(after > before + HELD as u64 / 2, "{before} then {after}");
        assert!(after < before + HELD as u64 * 8, "{before} then {after}");
        drop(held);
    }

    #[test]
    fn nothing_is_said_of_a_program_that_is_not_there() {
        assert_eq!(of(u32::MAX), None);
        assert_eq!(of(0), None);
    }
}
