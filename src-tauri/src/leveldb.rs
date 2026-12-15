//! Reads one value out of a LevelDB folder another program owns, without opening the database: its files are only
//! read, its lock is never taken and nothing is written. Chromium browsers keep an extension's settings this way.

use std::path::Path;

const BLOCK: usize = 32 * 1024;
const FOOTER: usize = 48;
const MAGIC: u64 = 0xdb47_7524_8b80_fb57;
const MAX_FILE: u64 = 64 << 20;
const MAX_UNPACKED: usize = 16 << 20;

struct Reader<'a> { data: &'a [u8], at: usize }

impl<'a> Reader<'a> {
    fn new(data: &'a [u8]) -> Self { Self { data, at: 0 } }
    fn done(&self) -> bool { self.at >= self.data.len() }
    fn byte(&mut self) -> Option<u8> { let b = *self.data.get(self.at)?; self.at += 1; Some(b) }
    fn take(&mut self, len: usize) -> Option<&'a [u8]> {
        let part = self.data.get(self.at..self.at.checked_add(len)?)?;
        self.at += len;
        Some(part)
    }
    fn varint(&mut self) -> Option<u64> {
        let mut out = 0u64;
        for shift in (0..64).step_by(7) {
            let b = self.byte()?;
            out |= u64::from(b & 0x7f) << shift;
            if b & 0x80 == 0 { return Some(out); }
        }
        None
    }
    fn len(&mut self) -> Option<usize> { usize::try_from(self.varint()?).ok() }
    fn sized(&mut self) -> Option<&'a [u8]> { let len = self.len()?; self.take(len) }
}

fn le(bytes: &[u8]) -> u64 { bytes.iter().rev().fold(0, |sum, b| sum << 8 | u64::from(*b)) }

fn unsnap(data: &[u8]) -> Option<Vec<u8>> {
    let mut r = Reader::new(data);
    let size = r.len().filter(|size| *size <= MAX_UNPACKED)?;
    let mut out = Vec::with_capacity(size);
    while !r.done() {
        let tag = r.byte()?;
        let (len, back) = match tag & 3 {
            0 => {
                let mut len = usize::from(tag >> 2);
                if len >= 60 { len = usize::try_from(le(r.take(len - 59)?)).ok()?; }
                out.extend_from_slice(r.take(len.checked_add(1)?)?);
                if out.len() > size { return None; }
                continue;
            }
            1 => (usize::from(tag >> 2 & 7) + 4, usize::from(tag >> 5) << 8 | usize::from(r.byte()?)),
            2 => (usize::from(tag >> 2) + 1, le(r.take(2)?) as usize),
            _ => (usize::from(tag >> 2) + 1, le(r.take(4)?) as usize),
        };
        if back == 0 || back > out.len() || out.len() + len > size { return None; }
        for _ in 0..len { out.push(out[out.len() - back]); }
    }
    (out.len() == size).then_some(out)
}

fn block(file: &[u8], at: usize, len: usize) -> Option<Vec<u8>> {
    let data = file.get(at..at.checked_add(len)?)?;
    match file.get(at + len)? { 0 => Some(data.to_vec()), 1 => unsnap(data), _ => None }
}

/// The entries of a block, each key put together from the part it shares with the one before it.
fn entries(block: &[u8], mut each: impl FnMut(&[u8], &[u8]) -> bool) -> Option<()> {
    let count = le(block.get(block.len().checked_sub(4)?..)?) as usize;
    let end = block.len().checked_sub(count.checked_mul(4)?.checked_add(4)?)?;
    let mut r = Reader::new(&block[..end]);
    let mut key = Vec::new();
    while !r.done() {
        let (shared, own, value) = (r.len()?, r.len()?, r.len()?);
        if shared > key.len() { return None; }
        key.truncate(shared);
        key.extend_from_slice(r.take(own)?);
        if !each(&key, r.take(value)?) { break; }
    }
    Some(())
}

/// What is kept for a key: the number of the write, and the value unless that write took it away.
type Found = Option<(u64, Option<Vec<u8>>)>;

fn newer(found: &mut Found, write: u64, value: Option<&[u8]>) {
    if found.as_ref().is_none_or(|(known, _)| write >= *known) { *found = Some((write, value.map(<[u8]>::to_vec))); }
}

fn in_table(file: &[u8], wanted: &[u8], found: &mut Found) -> Option<()> {
    let footer = file.get(file.len().checked_sub(FOOTER)?..)?;
    if le(&footer[FOOTER - 8..]) != MAGIC { return None; }
    let mut r = Reader::new(footer);
    r.varint()?; r.varint()?;
    let index = block(file, r.len()?, r.len()?)?;
    let mut blocks = Vec::new();
    entries(&index, |last, place| {
        let last = &last[..last.len().saturating_sub(8)];
        if last >= wanted {
            let mut r = Reader::new(place);
            if let (Some(at), Some(len)) = (r.len(), r.len()) { blocks.push((at, len)); }
        }
        last <= wanted
    })?;
    for (at, len) in blocks {
        entries(&block(file, at, len)?, |key, value| {
            let Some(split) = key.len().checked_sub(8) else { return false };
            if &key[..split] == wanted {
                let tail = le(&key[split..]);
                newer(found, tail >> 8, (tail & 0xff == 1).then_some(value));
            }
            &key[..split] <= wanted
        })?;
    }
    Some(())
}

fn in_batch(batch: &[u8], wanted: &[u8], found: &mut Found) -> Option<()> {
    let mut r = Reader::new(batch);
    let first = le(r.take(8)?);
    let count = le(r.take(4)?);
    for write in first..first.checked_add(count)? {
        let put = r.byte()? == 1;
        let key = r.sized()?;
        let value = if put { Some(r.sized()?) } else { None };
        if key == wanted { newer(found, write, value); }
    }
    Some(())
}

fn in_log(file: &[u8], wanted: &[u8], found: &mut Found) {
    let mut batch = Vec::new();
    for block in file.chunks(BLOCK) {
        let mut r = Reader::new(block);
        while let Some(head) = r.take(7) {
            let Some(part) = r.take(le(&head[4..6]) as usize) else { break };
            match head[6] {
                1 => { in_batch(part, wanted, found); }
                2 => batch = part.to_vec(),
                3 => batch.extend_from_slice(part),
                4 => { batch.extend_from_slice(part); in_batch(&batch, wanted, found); batch.clear(); }
                _ => break,
            }
        }
    }
}

/// The value last written for `key`, or nothing when it is not there, was taken away or cannot be read.
pub fn value_of(folder: &Path, key: &str) -> Option<Vec<u8>> {
    let mut found: Found = None;
    for entry in std::fs::read_dir(folder).ok()?.flatten() {
        let path = entry.path();
        let table = match path.extension().and_then(|e| e.to_str()) { Some("ldb" | "sst") => true, Some("log") => false, _ => continue };
        if entry.metadata().map_or(true, |m| m.len() > MAX_FILE) { continue; }
        let Ok(file) = std::fs::read(&path) else { continue };
        if table { in_table(&file, key.as_bytes(), &mut found); } else { in_log(&file, key.as_bytes(), &mut found); }
    }
    found?.1
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    fn varint(mut n: usize) -> Vec<u8> {
        let mut out = Vec::new();
        while n >= 0x80 { out.push(n as u8 | 0x80); n >>= 7; }
        out.push(n as u8);
        out
    }

    fn batch(first: u64, writes: &[(&str, Option<&str>)]) -> Vec<u8> {
        let mut out = first.to_le_bytes().to_vec();
        out.extend((writes.len() as u32).to_le_bytes());
        for (key, value) in writes {
            out.push(u8::from(value.is_some()));
            for part in [Some(*key), *value].into_iter().flatten() { out.extend(varint(part.len())); out.extend(part.as_bytes()); }
        }
        out
    }

    /// A log as LevelDB writes it: a batch that does not fit its block goes on in the next one.
    pub(crate) fn log(batches: &[Vec<u8>]) -> Vec<u8> {
        let mut out = Vec::new();
        for batch in batches {
            let (mut rest, mut first) = (batch.as_slice(), true);
            loop {
                let room = BLOCK - out.len() % BLOCK;
                if room < 7 { out.extend(vec![0; room]); continue; }
                let part = rest.len().min(room - 7);
                let last = part == rest.len();
                out.extend([0; 4]);
                out.extend((part as u16).to_le_bytes());
                out.push(match (first, last) { (true, true) => 1, (true, false) => 2, (false, false) => 3, (false, true) => 4 });
                out.extend(&rest[..part]);
                rest = &rest[part..];
                first = false;
                if last { break; }
            }
        }
        out
    }

    pub(crate) fn one_write(key: &str, value: &str) -> Vec<u8> { log(&[batch(1, &[(key, Some(value))])]) }

    fn packed(rows: &[(Vec<u8>, Vec<u8>)]) -> Vec<u8> {
        let (mut out, mut before) = (Vec::new(), Vec::new());
        for (key, value) in rows {
            let shared = key.iter().zip(&before).take_while(|(a, b)| a == b).count();
            for n in [shared, key.len() - shared, value.len()] { out.extend(varint(n)); }
            out.extend(&key[shared..]);
            out.extend(value);
            before.clone_from(key);
        }
        out.extend([0; 4]);
        out.extend(1u32.to_le_bytes());
        out
    }

    fn inner(key: &str, write: u64, put: bool) -> Vec<u8> {
        let mut out = key.as_bytes().to_vec();
        out.extend((write << 8 | u64::from(put)).to_le_bytes());
        out
    }

    fn table(blocks: &[Vec<(Vec<u8>, Vec<u8>)>]) -> Vec<u8> {
        let (mut out, mut index) = (Vec::new(), Vec::new());
        for rows in blocks {
            let data = packed(rows);
            let mut place = varint(out.len());
            place.extend(varint(data.len()));
            index.push((rows.last().unwrap().0.clone(), place));
            out.extend(data);
            out.extend([0; 5]);
        }
        let index = packed(&index);
        let mut footer = [varint(0), varint(0), varint(out.len()), varint(index.len())].concat();
        out.extend(index);
        out.extend([0; 5]);
        footer.resize(FOOTER - 8, 0);
        out.extend(footer);
        out.extend(MAGIC.to_le_bytes());
        out
    }

    fn folder(name: &str, files: &[(&str, Vec<u8>)]) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("spale-leveldb-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for (file, data) in files { std::fs::write(dir.join(file), data).unwrap(); }
        dir
    }

    #[test]
    fn the_last_write_counts_whichever_file_it_is_in() {
        let old = table(&[
            vec![(inner("account", 3, true), b"x".to_vec()), (inner("device", 9, true), b"old".to_vec())],
            vec![(inner("device", 4, true), b"older".to_vec()), (inner("deviceName", 8, true), b"no".to_vec())],
            vec![(inner("zoom", 2, true), b"z".to_vec())],
        ]);
        let dir = folder("last", &[("000002.ldb", old), ("CURRENT", b"MANIFEST-1".to_vec())]);
        assert_eq!(value_of(&dir, "device").as_deref(), Some(b"old".as_slice()));
        assert_eq!(value_of(&dir, "zoom").as_deref(), Some(b"z".as_slice()));
        assert_eq!(value_of(&dir, "dev"), None);
        let long = "y".repeat(3 * BLOCK);
        std::fs::write(dir.join("000003.log"), log(&[batch(20, &[("filler", Some(&long)), ("device", Some("new"))]), batch(22, &[("zoom", None)])])).unwrap();
        assert_eq!(value_of(&dir, "device").as_deref(), Some(b"new".as_slice()));
        assert_eq!(value_of(&dir, "zoom"), None, "taken away after the table was written");
        assert_eq!(value_of(&dir, "filler").map(|v| v.len()), Some(long.len()));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn packed_text_is_unpacked_and_damage_is_refused() {
        // "abcabcabcabc" and then "-": a literal, a copy that reads what it just wrote, a literal.
        assert_eq!(unsnap(&[13, 2 << 2, b'a', b'b', b'c', 5 << 2 | 1, 3, 0, b'-']).as_deref(), Some(b"abcabcabcabc-".as_slice()));
        assert_eq!(unsnap(&[13, 2 << 2, b'a', b'b', b'c', 5 << 2 | 1, 4]), None, "a copy from before the start");
        assert_eq!(unsnap(&[200, 200, 200, 200, 15]), None);
        let whole = table(&[vec![(inner("device", 1, true), b"v".to_vec())]]);
        let cut: Vec<u8> = whole[..whole.len() - 9].to_vec();
        let mut wrong = whole.clone();
        wrong[0] = 0xff;
        let dir = folder("damage", &[("1.ldb", cut), ("2.ldb", wrong), ("3.log", vec![7; 100]), ("4.ldb", Vec::new())]);
        assert_eq!(value_of(&dir, "device"), None);
        std::fs::write(dir.join("5.ldb"), whole).unwrap();
        assert_eq!(value_of(&dir, "device").as_deref(), Some(b"v".as_slice()));
        std::fs::remove_dir_all(dir).unwrap();
    }
}
