use std::io::Write;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const FLUSH_INTERVAL: Duration = Duration::from_millis(33);
const FLUSH_BYTES: usize = 32 * 1024;
const DSR_QUERY: &[u8] = b"\x1b[6n";
pub(crate) const DSR_REPLY: &[u8] = b"\x1b[1;1R";

pub fn pump(
    chunks: Receiver<Vec<u8>>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    headless: bool,
    mut emit: impl FnMut(String),
) {
    let mut pending = Vec::with_capacity(FLUSH_BYTES);
    let mut carry = Vec::new();
    let mut owes_dsr = headless;
    let mut deadline = Instant::now() + FLUSH_INTERVAL;
    loop {
        let next = if pending.is_empty() {
            chunks.recv().map_err(|_| RecvTimeoutError::Disconnected)
        } else {
            chunks.recv_timeout(deadline.saturating_duration_since(Instant::now()))
        };
        let ended = match next {
            Ok(chunk) => {
                if pending.is_empty() {
                    deadline = Instant::now() + FLUSH_INTERVAL;
                    pending.append(&mut carry);
                }
                pending.extend(chunk);
                if owes_dsr {
                    if let Some(at) = pending.windows(DSR_QUERY.len()).position(|p| p == DSR_QUERY) {
                        let replied = writer.lock().ok().map(|mut w| {
                            w.write_all(DSR_REPLY).and_then(|_| w.flush()).is_ok()
                        }).unwrap_or(false);
                        if replied {
                            pending.drain(at..at + DSR_QUERY.len());
                            owes_dsr = false;
                        }
                    }
                }
                if pending.len() < FLUSH_BYTES && Instant::now() < deadline { continue; }
                false
            }
            Err(RecvTimeoutError::Timeout) => false,
            Err(RecvTimeoutError::Disconnected) => true,
        };
        if ended { pending.append(&mut carry); }
        let held = if owes_dsr && !ended {
            (1..DSR_QUERY.len()).rev().find(|&n| pending.ends_with(&DSR_QUERY[..n])).unwrap_or(0)
        } else { 0 };
        let dsr_tail = pending.split_off(pending.len() - held);
        let (text, utf8_tail) = decode(&pending, ended);
        if !text.is_empty() { emit(text); }
        carry = utf8_tail;
        carry.extend(dsr_tail);
        pending.clear();
        if ended { break; }
    }
}

fn decode(bytes: &[u8], ended: bool) -> (String, Vec<u8>) {
    let mut text = String::new();
    let mut remaining = bytes;
    loop {
        match std::str::from_utf8(remaining) {
            Ok(valid) => { text.push_str(valid); return (text, Vec::new()); }
            Err(error) => {
                text.push_str(std::str::from_utf8(&remaining[..error.valid_up_to()]).unwrap());
                remaining = &remaining[error.valid_up_to()..];
                match error.error_len() {
                    Some(length) => { text.push('\u{fffd}'); remaining = &remaining[length..]; }
                    None if ended => { text.push_str(&String::from_utf8_lossy(remaining)); return (text, Vec::new()); }
                    None => return (text, remaining.to_vec()),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::mpsc::{self, Sender};

    struct Spy(Sender<Vec<u8>>);
    impl Write for Spy {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.send(bytes.to_vec()).unwrap(); Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> { Ok(()) }
    }
    fn start(headless: bool) -> (Sender<Vec<u8>>, Receiver<String>, Receiver<Vec<u8>>, std::thread::JoinHandle<()>) {
        let (tx, rx) = mpsc::channel();
        let (out, output) = mpsc::channel();
        let (reply, replies) = mpsc::channel();
        let writer: Arc<Mutex<Box<dyn Write + Send>>> = Arc::new(Mutex::new(Box::new(Spy(reply))));
        let worker = std::thread::spawn(move || pump(rx, writer, headless, |text| { out.send(text).unwrap(); }));
        (tx, output, replies, worker)
    }
    #[test]
    fn answers_startup_without_waiting_for_the_shell_to_speak_again() {
        let (tx, output, replies, worker) = start(true);
        tx.send(DSR_QUERY.to_vec()).unwrap();
        assert_eq!(replies.recv_timeout(Duration::from_secs(1)).unwrap(), DSR_REPLY);
        tx.send(b"ready> ".to_vec()).unwrap();
        assert_eq!(output.recv_timeout(Duration::from_secs(1)).unwrap(), "ready> ");
        drop(tx); worker.join().unwrap();
    }
    #[test]
    fn split_startup_query_is_answered_once_and_not_replayed_to_xterm() {
        let (tx, output, replies, worker) = start(true);
        tx.send(b"banner\x1b[".to_vec()).unwrap();
        assert_eq!(output.recv_timeout(Duration::from_secs(1)).unwrap(), "banner");
        tx.send(b"6n".to_vec()).unwrap();
        assert_eq!(replies.recv_timeout(Duration::from_secs(1)).unwrap(), DSR_REPLY);
        tx.send(b"later\x1b[6n".to_vec()).unwrap();
        assert_eq!(output.recv_timeout(Duration::from_secs(1)).unwrap(), "later\x1b[6n");
        assert!(replies.try_recv().is_err());
        drop(tx); worker.join().unwrap();
    }
    #[test]
    fn visible_terminal_keeps_its_cursor_query() {
        let (tx, output, replies, worker) = start(false);
        tx.send(DSR_QUERY.to_vec()).unwrap();
        assert_eq!(output.recv_timeout(Duration::from_secs(1)).unwrap().as_bytes(), DSR_QUERY);
        assert!(replies.try_recv().is_err());
        drop(tx); worker.join().unwrap();
    }
    #[test]
    fn unicode_survives_flush_boundaries_and_final_bytes_are_drained() {
        let (tx, output, _, worker) = start(false);
        tx.send(vec![b'A', 0xf0, 0x9f]).unwrap();
        assert_eq!(output.recv_timeout(Duration::from_secs(1)).unwrap(), "A");
        tx.send(vec![0x98, 0x80, b'B']).unwrap();
        drop(tx); worker.join().unwrap();
        assert_eq!(output.recv().unwrap(), "😀B");
        assert_eq!(decode(&[0xff, b'X'], true).0, "�X");
    }
}
