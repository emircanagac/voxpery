//! Removes where and with what a picture or video was taken from the files people send.
//!
//! The pixels, frames and sound are never touched or encoded again: the places that hold the
//! details are overwritten where they stand, so nothing else in the file moves. JPEG and PNG are
//! re-encoded elsewhere (`AttachmentService`), which drops their details too.

use std::{collections::HashSet, ops::Range};

/// What cleaning a file led to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MetadataCleanup {
    /// Nothing is left, or the type holds no such details.
    Clean,
    /// The file may still say where or with what it was recorded.
    MayRemain,
}

/// Overwrites the details in `bytes`, whose type is `content_type`. The length stays the same.
pub fn overwrite_metadata(content_type: &str, bytes: &mut [u8]) -> MetadataCleanup {
    let cleaned = match content_type {
        "image/tiff" => clean_tiff(bytes),
        "image/avif" | "image/heic" => clean_iso_media(bytes, Tags::Remove),
        "video/mp4" | "video/quicktime" => clean_iso_media(bytes, Tags::Remove),
        // The title, artist and cover of a song stay; the place of a voice memo does not.
        "audio/mp4" => clean_iso_media(bytes, Tags::KeepAllButPlace),
        "video/x-matroska" | "video/x-msvideo" | "video/mpeg" => None,
        _ => Some(()),
    };
    match cleaned {
        Some(()) => MetadataCleanup::Clean,
        None => MetadataCleanup::MayRemain,
    }
}

/// What to overwrite, applied at the end: a file that cannot be read to its end stays as it was.
/// A file cannot ask for more work than its own length allows, however its parts point at each
/// other.
struct Eraser {
    writes: Vec<Write>,
    budget: usize,
}

enum Write {
    Fill(Range<usize>, u8),
    Bytes(usize, &'static [u8]),
}

impl Eraser {
    fn new(length: usize) -> Self {
        Self {
            writes: Vec::new(),
            budget: length.saturating_mul(2),
        }
    }

    fn erase(&mut self, range: Range<usize>, fill: u8) -> Option<()> {
        self.budget = self.budget.checked_sub(range.len())?;
        self.writes.push(Write::Fill(range, fill));
        Some(())
    }

    fn put(&mut self, start: usize, content: &'static [u8]) {
        self.writes.push(Write::Bytes(start, content));
    }

    fn apply(self, bytes: &mut [u8]) {
        for write in self.writes {
            match write {
                Write::Fill(range, fill) => {
                    if let Some(part) = bytes.get_mut(range) {
                        part.fill(fill);
                    }
                }
                Write::Bytes(start, content) => {
                    if let Some(part) = bytes.get_mut(start..start + content.len()) {
                        part.copy_from_slice(content);
                    }
                }
            }
        }
    }
}

// MP4, QuickTime, HEIC and AVIF (ISO base media file format).

#[derive(Clone, Copy, PartialEq, Eq)]
enum Tags {
    Remove,
    KeepAllButPlace,
}

/// One box: its type, where it starts and where its content is.
struct Atom {
    kind: [u8; 4],
    start: usize,
    body: Range<usize>,
}

const MAX_ATOMS: usize = 100_000;

/// The boxes that lie one after another in `range`; `None` when they do not fill it.
fn atoms(bytes: &[u8], range: Range<usize>) -> Option<Vec<Atom>> {
    let mut found = Vec::new();
    let mut start = range.start;
    while start < range.end {
        // QuickTime may close a list with four zero bytes.
        if range.end - start < 8 {
            return bytes[start..range.end]
                .iter()
                .all(|byte| *byte == 0)
                .then_some(found);
        }
        let size = be_u32(bytes, start)? as usize;
        let kind: [u8; 4] = bytes.get(start + 4..start + 8)?.try_into().ok()?;
        let (header, size) = match size {
            0 => (8, range.end - start),
            1 => (16, usize::try_from(be_u64(bytes, start + 8)?).ok()?),
            size => (8, size),
        };
        let end = start.checked_add(size)?;
        if size < header || end > range.end || found.len() >= MAX_ATOMS {
            return None;
        }
        found.push(Atom {
            kind,
            start,
            body: start + header..end,
        });
        start = end;
    }
    Some(found)
}

fn clean_iso_media(bytes: &mut [u8], tags: Tags) -> Option<()> {
    let mut eraser = Eraser::new(bytes.len());
    let top = atoms(bytes, 0..bytes.len())?;
    let fragmented = top.iter().any(|atom| &atom.kind == b"moof");
    for atom in top {
        match &atom.kind {
            b"moov" => clean_movie(bytes, atom.body, tags, fragmented, &mut eraser)?,
            b"meta" => clean_items(bytes, atom.body, &mut eraser)?,
            // XMP and the makers' own boxes.
            b"uuid" | b"udta" => free(&atom, &mut eraser)?,
            _ => {}
        }
    }
    eraser.apply(bytes);
    Some(())
}

/// Turns a box into unused space of the same size.
fn free(atom: &Atom, eraser: &mut Eraser) -> Option<()> {
    eraser.erase(atom.body.clone(), 0)?;
    eraser.put(atom.start + 4, b"free");
    Some(())
}

fn clean_movie(
    bytes: &[u8],
    movie: Range<usize>,
    tags: Tags,
    fragmented: bool,
    eraser: &mut Eraser,
) -> Option<()> {
    for atom in atoms(bytes, movie)? {
        match &atom.kind {
            b"udta" | b"meta" => clean_user_data(bytes, &atom, tags, eraser)?,
            b"uuid" => free(&atom, eraser)?,
            b"mvhd" => erase_times(bytes, &atom, eraser)?,
            // A compressed movie header cannot be looked into.
            b"cmov" => return None,
            b"trak" => clean_track(bytes, &atom, tags, fragmented, eraser)?,
            _ => {}
        }
    }
    Some(())
}

fn clean_user_data(bytes: &[u8], atom: &Atom, tags: Tags, eraser: &mut Eraser) -> Option<()> {
    if tags == Tags::Remove {
        return free(atom, eraser);
    }
    if &atom.kind == b"meta" {
        // iTunes keeps songs' details inside `udta`; a list of its own is the recorder's.
        return free(atom, eraser);
    }
    for entry in atoms(bytes, atom.body.clone())? {
        if matches!(&entry.kind, b"\xa9xyz" | b"loci" | b"uuid") {
            free(&entry, eraser)?;
        }
    }
    Some(())
}

/// `mvhd`, `tkhd` and `mdhd` start with when the recording was made; zero means unknown.
fn erase_times(bytes: &[u8], atom: &Atom, eraser: &mut Eraser) -> Option<()> {
    let length = if *bytes.get(atom.body.start)? == 1 {
        16
    } else {
        8
    };
    let start = atom.body.start + 4;
    if start + length > atom.body.end {
        return None;
    }
    eraser.erase(start..start + length, 0)
}

fn clean_track(
    bytes: &[u8],
    track: &Atom,
    tags: Tags,
    fragmented: bool,
    eraser: &mut Eraser,
) -> Option<()> {
    let parts = atoms(bytes, track.body.clone())?;
    let media = parts.iter().find(|atom| &atom.kind == b"mdia");
    let media_parts = match media {
        Some(media) => atoms(bytes, media.body.clone())?,
        None => Vec::new(),
    };
    let handler = media_parts
        .iter()
        .find(|atom| &atom.kind == b"hdlr")
        .and_then(|atom| bytes.get(atom.body.start + 8..atom.body.start + 12));
    // Phones, drones and action cameras record the place as a track of its own, sample by sample.
    if handler == Some(b"meta") {
        // The samples of a fragmented file are listed elsewhere.
        if fragmented {
            return None;
        }
        if let Some(info) = media_parts.iter().find(|atom| &atom.kind == b"minf") {
            erase_samples(bytes, info.body.clone(), eraser)?;
        }
        return free(track, eraser);
    }
    for atom in &parts {
        match &atom.kind {
            b"udta" | b"meta" => clean_user_data(bytes, atom, tags, eraser)?,
            b"uuid" => free(atom, eraser)?,
            b"tkhd" => erase_times(bytes, atom, eraser)?,
            _ => {}
        }
    }
    for atom in &media_parts {
        match &atom.kind {
            b"mdhd" => erase_times(bytes, atom, eraser)?,
            b"udta" | b"meta" => clean_user_data(bytes, atom, tags, eraser)?,
            _ => {}
        }
    }
    Some(())
}

/// Overwrites the samples of a track: its chunks are found through `stco`/`co64`, `stsc`, `stsz`.
fn erase_samples(bytes: &[u8], info: Range<usize>, eraser: &mut Eraser) -> Option<()> {
    let info = atoms(bytes, info)?;
    let table = info.iter().find(|atom| &atom.kind == b"stbl")?;
    let table = atoms(bytes, table.body.clone())?;
    let find = |kind: &[u8; 4]| {
        table
            .iter()
            .find(|atom| &atom.kind == kind)
            .map(|atom| atom.body.clone())
    };

    let sizes = find(b"stsz")?;
    let same_size = be_u32(bytes, sizes.start + 4)? as usize;
    let sample_count = be_u32(bytes, sizes.start + 8)? as usize;
    let size_of = |sample: usize| -> Option<usize> {
        if same_size > 0 {
            return Some(same_size);
        }
        let at = sizes
            .start
            .checked_add(12)?
            .checked_add(sample.checked_mul(4)?)?;
        (at + 4 <= sizes.end)
            .then(|| be_u32(bytes, at))?
            .map(|size| size as usize)
    };

    let (offsets, wide) = match find(b"stco") {
        Some(offsets) => (offsets, false),
        None => (find(b"co64")?, true),
    };
    let chunk_count = be_u32(bytes, offsets.start + 4)? as usize;
    let runs = find(b"stsc")?;
    let run_count = be_u32(bytes, runs.start + 4)? as usize;
    let run = |index: usize| -> Option<(usize, usize)> {
        let at = runs
            .start
            .checked_add(8)?
            .checked_add(index.checked_mul(12)?)?;
        (index < run_count && at + 12 <= runs.end).then_some(())?;
        Some((be_u32(bytes, at)? as usize, be_u32(bytes, at + 4)? as usize))
    };

    let (mut sample, mut run_index) = (0, 0);
    for chunk in 0..chunk_count {
        if sample >= sample_count {
            break;
        }
        while run(run_index + 1).is_some_and(|(first, _)| first <= chunk + 1) {
            run_index += 1;
        }
        let at = offsets.start + 8 + chunk.checked_mul(if wide { 8 } else { 4 })?;
        if at >= offsets.end {
            return None;
        }
        let start = if wide {
            usize::try_from(be_u64(bytes, at)?).ok()?
        } else {
            be_u32(bytes, at)? as usize
        };
        let in_chunk = run(run_index)?.1.min(sample_count - sample);
        let mut end = start;
        for _ in 0..in_chunk {
            end = end.checked_add(size_of(sample)?)?;
            sample += 1;
            if end > bytes.len() {
                return None;
            }
        }
        eraser.erase(start..end, 0)?;
    }
    Some(())
}

/// An Exif item that says nothing: no offset to skip, then a TIFF header with an empty directory.
const EMPTY_EXIF: [u8; 18] = [
    0, 0, 0, 0, b'I', b'I', b'*', 0, 8, 0, 0, 0, 0, 0, 0, 0, 0, 0,
];

/// HEIC and AVIF list what the file contains as items; the Exif and XMP ones are emptied.
fn clean_items(bytes: &[u8], meta: Range<usize>, eraser: &mut Eraser) -> Option<()> {
    // `meta` is a full box: four bytes of version and flags come first.
    let parts = atoms(bytes, meta.start.checked_add(4)?..meta.end)?;
    let find = |kind: &[u8; 4]| parts.iter().find(|atom| &atom.kind == kind);
    let Some(list) = find(b"iinf") else {
        return Some(());
    };
    let first = list.body.start
        + if *bytes.get(list.body.start)? == 0 {
            6
        } else {
            8
        };
    let (mut exif, mut other) = (HashSet::new(), HashSet::new());
    for entry in atoms(bytes, first..list.body.end)? {
        let version = *bytes.get(entry.body.start)?;
        if &entry.kind != b"infe" || version < 2 {
            return None;
        }
        let (id, after_id) = if version == 2 {
            (
                be_u16(bytes, entry.body.start + 4)? as u32,
                entry.body.start + 6,
            )
        } else {
            (be_u32(bytes, entry.body.start + 4)?, entry.body.start + 8)
        };
        // The protection index comes before the type.
        match bytes.get(after_id + 2..after_id + 6)? {
            b"Exif" => exif.insert(id),
            // The only text items of a photo are XMP.
            b"mime" => other.insert(id),
            _ => false,
        };
    }
    if exif.is_empty() && other.is_empty() {
        return Some(());
    }

    let data = find(b"idat").map(|atom| atom.body.clone());
    let places = item_places(bytes, &find(b"iloc")?.body, data)?;
    for id in exif.iter().chain(&other) {
        let extents = places.iter().filter(|(item, _)| item == id);
        for (index, (_, place)) in extents.enumerate() {
            let is_exif = exif.contains(id);
            eraser.erase(place.clone(), if is_exif { 0 } else { b' ' })?;
            if is_exif && index == 0 && place.len() >= EMPTY_EXIF.len() {
                eraser.put(place.start, &EMPTY_EXIF);
            }
        }
    }
    Some(())
}

/// Where the content of each item is: `iloc`, with `data` for the items kept in the `idat` box.
fn item_places(
    bytes: &[u8],
    list: &Range<usize>,
    data: Option<Range<usize>>,
) -> Option<Vec<(u32, Range<usize>)>> {
    let version = *bytes.get(list.start)?;
    if version > 2 {
        return None;
    }
    let sizes = be_u16(bytes, list.start + 4)?;
    let nibble = |shift: u16| usize::from(sizes >> shift & 0xf);
    let (offset_size, length_size, base_size) = (nibble(12), nibble(8), nibble(4));
    let index_size = if version == 0 { 0 } else { nibble(0) };

    let mut reader = Reader {
        bytes: bytes.get(..list.end)?,
        at: list.start + 6,
    };
    let id_size = if version == 2 { 4 } else { 2 };
    let count = reader.number(id_size)?;
    let mut places = Vec::new();
    for _ in 0..count {
        let id = u32::try_from(reader.number(id_size)?).ok()?;
        let method = if version == 0 {
            0
        } else {
            reader.number(2)? & 0xf
        };
        // The file the data is in: only this one.
        if reader.number(2)? != 0 {
            return None;
        }
        let base = reader.number(base_size)?;
        for _ in 0..reader.number(2)? {
            reader.number(index_size)?;
            let offset = base.checked_add(reader.number(offset_size)?)?;
            let length = reader.number(length_size)?;
            let (within, origin) = match method {
                0 => (0..bytes.len(), 0),
                1 => {
                    let data = data.clone()?;
                    (data.clone(), data.start)
                }
                _ => return None,
            };
            let start = origin.checked_add(offset)?;
            // Without a length the item is the whole rest, which nothing here should erase.
            let end = start.checked_add(length)?;
            if length == 0 || end > within.end || places.len() >= MAX_ATOMS {
                return None;
            }
            places.push((id, start..end));
        }
    }
    Some(places)
}

struct Reader<'a> {
    bytes: &'a [u8],
    at: usize,
}

impl Reader<'_> {
    /// The next number, `size` bytes long; nothing is read for size 0.
    fn number(&mut self, size: usize) -> Option<usize> {
        if size > 8 {
            return None;
        }
        let part = self.bytes.get(self.at..self.at + size)?;
        self.at += size;
        let value = part
            .iter()
            .fold(0_u64, |value, byte| value << 8 | u64::from(*byte));
        usize::try_from(value).ok()
    }
}

// TIFF.

/// Description, maker, model, software, date, artist, host computer, copyright, XMP, IPTC,
/// Photoshop data, and the serial number, owner and private data of raw photos.
const TIFF_DETAIL_TAGS: [u16; 21] = [
    270, 271, 272, 305, 306, 315, 316, 700, 33432, 33723, 34377, 40092, 40093, 40094, 40095, 50708,
    50735, 50740, 50784, 51043, 51081,
];
/// The Exif and GPS directories: removed with everything in them.
const TIFF_DETAIL_DIRECTORIES: [u16; 2] = [34665, 34853];
/// Directories of further pictures in the file: cleaned like the first one.
const TIFF_PICTURE_DIRECTORIES: u16 = 330;
const MAX_TIFF_DIRECTORIES: usize = 1_000;

struct Tiff<'a> {
    bytes: &'a mut [u8],
    little_endian: bool,
}

impl Tiff<'_> {
    fn u16(&self, at: usize) -> Option<u16> {
        let part = self.bytes.get(at..at + 2)?.try_into().ok()?;
        Some(if self.little_endian {
            u16::from_le_bytes(part)
        } else {
            u16::from_be_bytes(part)
        })
    }

    fn u32(&self, at: usize) -> Option<usize> {
        let part = self.bytes.get(at..at + 4)?.try_into().ok()?;
        Some(if self.little_endian {
            u32::from_le_bytes(part)
        } else {
            u32::from_be_bytes(part)
        } as usize)
    }

    /// Where the values of the entry at `entry` are: in the entry itself when they fit.
    fn values(&self, entry: usize) -> Option<Range<usize>> {
        let size = match self.u16(entry + 2)? {
            1 | 2 | 6 | 7 => 1,
            3 | 8 => 2,
            4 | 9 | 11 | 13 => 4,
            5 | 10 | 12 => 8,
            _ => return None,
        };
        let length = self.u32(entry + 4)?.checked_mul(size)?;
        let start = if length <= 4 {
            entry + 8
        } else {
            self.u32(entry + 8)?
        };
        let end = start.checked_add(length)?;
        (end <= self.bytes.len()).then_some(start..end)
    }
}

/// Unlike the other types this works on a copy, because entries are taken out one by one.
fn clean_tiff(bytes: &mut [u8]) -> Option<()> {
    let mut copy = bytes.to_vec();
    clean_tiff_directories(&mut copy)?;
    bytes.copy_from_slice(&copy);
    Some(())
}

fn clean_tiff_directories(bytes: &mut [u8]) -> Option<()> {
    let little_endian = bytes.starts_with(b"II");
    let mut budget = bytes.len().saturating_mul(2);
    let tiff = Tiff {
        bytes,
        little_endian,
    };
    // Directories with whether all of their entries go.
    let mut open = vec![(tiff.u32(4)?, false)];
    let mut seen = HashSet::new();
    while let Some((directory, remove_all)) = open.pop() {
        if directory == 0 || !seen.insert(directory) {
            continue;
        }
        if seen.len() > MAX_TIFF_DIRECTORIES {
            return None;
        }
        let count = usize::from(tiff.u16(directory)?);
        let first = directory + 2;
        let end = first + count * 12 + 4;
        if end > tiff.bytes.len() {
            return None;
        }
        let next = tiff.u32(end - 4)?;
        if !remove_all {
            open.push((next, false));
        }

        let mut kept = 0;
        for index in 0..count {
            let entry = first + index * 12;
            let tag = tiff.u16(entry)?;
            let is_detail_directory =
                TIFF_DETAIL_DIRECTORIES.contains(&tag) || remove_all && tag == 40965;
            if is_detail_directory {
                open.push((tiff.u32(entry + 8)?, true));
            } else if tag == TIFF_PICTURE_DIRECTORIES && !remove_all {
                let places = tiff.values(entry)?;
                for at in places.step_by(4).take(MAX_TIFF_DIRECTORIES) {
                    open.push((tiff.u32(at)?, false));
                }
            }
            if remove_all || is_detail_directory || TIFF_DETAIL_TAGS.contains(&tag) {
                if !is_detail_directory {
                    let values = tiff.values(entry)?;
                    budget = budget.checked_sub(values.len())?;
                    tiff.bytes[values].fill(0);
                }
                continue;
            }
            let target = first + kept * 12;
            tiff.bytes.copy_within(entry..entry + 12, target);
            kept += 1;
        }
        if remove_all {
            tiff.bytes[directory..end].fill(0);
            continue;
        }
        // The link to the next directory follows the last entry that is left.
        let kept_end = first + kept * 12;
        tiff.bytes.copy_within(end - 4..end, kept_end);
        tiff.bytes[kept_end + 4..end].fill(0);
        let kept = u16::try_from(kept).ok()?;
        let kept = if little_endian {
            kept.to_le_bytes()
        } else {
            kept.to_be_bytes()
        };
        tiff.bytes[directory..first].copy_from_slice(&kept);
    }
    Some(())
}

fn be_u16(bytes: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_be_bytes(bytes.get(at..at + 2)?.try_into().ok()?))
}

fn be_u32(bytes: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_be_bytes(bytes.get(at..at + 4)?.try_into().ok()?))
}

fn be_u64(bytes: &[u8], at: usize) -> Option<u64> {
    Some(u64::from_be_bytes(bytes.get(at..at + 8)?.try_into().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLACE: &[u8] = b"+41.0082+028.9784/";
    const DEVICE: &[u8] = b"PhoneMaker 12";

    fn holds(bytes: &[u8], text: &[u8]) -> bool {
        bytes.windows(text.len()).any(|part| part == text)
    }

    fn atom(kind: &[u8; 4], content: &[u8]) -> Vec<u8> {
        let size = u32::try_from(content.len() + 8).unwrap().to_be_bytes();
        [&size, kind.as_slice(), content].concat()
    }

    fn numbers(values: &[u32]) -> Vec<u8> {
        values
            .iter()
            .flat_map(|value| value.to_be_bytes())
            .collect()
    }

    fn handler(kind: &[u8; 4]) -> Vec<u8> {
        atom(b"hdlr", &[&[0; 8], kind.as_slice(), &[0; 13]].concat())
    }

    /// A movie with a picture track and a track that holds the place as samples.
    fn movie(brand: &[u8; 4], extra: &[Vec<u8>]) -> Vec<u8> {
        let head = atom(b"ftyp", &[brand.as_slice(), &[0; 4], brand].concat());
        let picture_data = b"PICTUREDATA";
        let data = atom(b"mdat", &[picture_data, PLACE, PLACE].concat());
        let samples = u32::try_from(head.len() + 8 + picture_data.len()).unwrap();
        let sample = u32::try_from(PLACE.len()).unwrap();
        let table = atom(
            b"stbl",
            &[
                atom(b"stsz", &numbers(&[0, 0, 2, sample, sample])),
                atom(b"stsc", &numbers(&[0, 1, 1, 2, 1])),
                atom(b"stco", &numbers(&[0, 1, samples])),
            ]
            .concat(),
        );
        let place_track = atom(
            b"trak",
            &atom(b"mdia", &[handler(b"meta"), atom(b"minf", &table)].concat()),
        );
        let user_data = atom(b"udta", &atom(b"\xa9xyz", PLACE));
        let picture_track = atom(
            b"trak",
            &[
                atom(b"tkhd", &numbers(&[0, 7, 7, 1])),
                atom(
                    b"mdia",
                    &[atom(b"mdhd", &numbers(&[0, 7, 7, 9])), handler(b"vide")].concat(),
                ),
                user_data.clone(),
            ]
            .concat(),
        );
        let movie = atom(
            b"moov",
            &[
                atom(b"mvhd", &numbers(&[0, 7, 7, 1000])),
                picture_track,
                place_track,
                atom(b"meta", &[handler(b"mdta"), atom(b"ilst", DEVICE)].concat()),
                user_data,
            ]
            .concat(),
        );
        [head, data, atom(b"uuid", DEVICE), movie, extra.concat()].concat()
    }

    #[test]
    fn videos_lose_place_and_device_but_no_picture() {
        for (brand, content_type) in [(b"isom", "video/mp4"), (b"qt  ", "video/quicktime")] {
            let source = movie(brand, &[]);
            assert!(holds(&source, PLACE) && holds(&source, DEVICE));
            let mut cleaned = source.clone();
            assert_eq!(
                overwrite_metadata(content_type, &mut cleaned),
                MetadataCleanup::Clean
            );
            assert_eq!(cleaned.len(), source.len());
            assert!(!holds(&cleaned, PLACE), "{content_type}");
            assert!(!holds(&cleaned, DEVICE), "{content_type}");
            assert!(holds(&cleaned, b"PICTUREDATA"));
            assert!(holds(&cleaned, &atom(b"mvhd", &numbers(&[0, 0, 0, 1000]))));
            assert!(holds(&cleaned, b"vide"));
            assert!(atoms(&cleaned, 0..cleaned.len()).is_some());
        }
    }

    #[test]
    fn a_video_that_cannot_be_read_stays_as_it_is_and_says_so() {
        let source = movie(b"isom", &[]);
        for mut broken in [
            source[..source.len() - 5].to_vec(),
            movie(b"isom", &[atom(b"moof", b"")]),
            movie(b"isom", &[atom(b"moov", &atom(b"cmov", b"packed"))]),
        ] {
            let before = broken.clone();
            assert_eq!(
                overwrite_metadata("video/mp4", &mut broken),
                MetadataCleanup::MayRemain
            );
            assert_eq!(broken, before);
        }
        assert_eq!(
            overwrite_metadata("video/x-matroska", &mut [0; 8]),
            MetadataCleanup::MayRemain
        );
    }

    #[test]
    fn songs_keep_their_title_and_voice_memos_lose_their_place() {
        let tags = atom(b"meta", b"ilst Title of the song");
        let source = atom(
            b"moov",
            &atom(b"udta", &[tags, atom(b"\xa9xyz", PLACE)].concat()),
        );
        let mut cleaned = source;
        assert_eq!(
            overwrite_metadata("audio/mp4", &mut cleaned),
            MetadataCleanup::Clean
        );
        assert!(holds(&cleaned, b"Title of the song"));
        assert!(!holds(&cleaned, PLACE));
    }

    /// A photo with a picture, an Exif and an XMP item, the last one kept in `idat`.
    fn photo(brand: &[u8; 4]) -> Vec<u8> {
        let exif = [b"\0\0\0\0MM\0*Exif ".as_slice(), PLACE, DEVICE].concat();
        let entry = |id: u16, kind: &[u8; 4]| {
            atom(
                b"infe",
                &[
                    &[2, 0, 0, 0],
                    id.to_be_bytes().as_slice(),
                    &[0, 0],
                    kind,
                    &[0],
                ]
                .concat(),
            )
        };
        let items = [entry(1, b"av01"), entry(2, b"Exif"), entry(3, b"mime")].concat();
        let list = atom(b"iinf", &[&[0, 0, 0, 0, 0, 3], items.as_slice()].concat());
        let picture = b"PICTUREDATA";
        let head = atom(b"ftyp", &[brand.as_slice(), &[0; 4], brand].concat());
        let locations = |data: usize| {
            let place = |id: u16, method: u16, offset: usize, length: usize| {
                [
                    id.to_be_bytes().as_slice(),
                    &method.to_be_bytes(),
                    &[0, 0, 0, 1],
                    &numbers(&[offset as u32, length as u32]),
                ]
                .concat()
            };
            atom(
                b"iloc",
                &[
                    [1, 0, 0, 0, 0x44, 0, 0, 3].as_slice(),
                    &place(1, 0, data, picture.len()),
                    &place(2, 0, data + picture.len(), exif.len()),
                    &place(3, 1, 0, PLACE.len()),
                ]
                .concat(),
            )
        };
        let meta = |data: usize| {
            atom(
                b"meta",
                &[
                    [0; 4].as_slice(),
                    &handler(b"pict"),
                    &list,
                    &locations(data),
                    &atom(b"idat", PLACE),
                ]
                .concat(),
            )
        };
        let data = head.len() + meta(0).len() + 8;
        [
            head,
            meta(data),
            atom(b"mdat", &[picture.as_slice(), &exif].concat()),
        ]
        .concat()
    }

    #[test]
    fn heic_and_avif_photos_lose_their_exif_and_xmp_items() {
        for (brand, content_type) in [(b"avif", "image/avif"), (b"heic", "image/heic")] {
            let source = photo(brand);
            assert!(holds(&source, PLACE) && holds(&source, DEVICE));
            let mut cleaned = source.clone();
            assert_eq!(
                overwrite_metadata(content_type, &mut cleaned),
                MetadataCleanup::Clean
            );
            assert_eq!(cleaned.len(), source.len());
            assert!(!holds(&cleaned, PLACE) && !holds(&cleaned, DEVICE));
            assert!(holds(&cleaned, b"PICTUREDATA"));
            assert!(holds(&cleaned, &EMPTY_EXIF));
        }
    }

    fn tiff(little_endian: bool) -> Vec<u8> {
        let short = |value: u16| match little_endian {
            true => value.to_le_bytes(),
            false => value.to_be_bytes(),
        };
        let long = |value: usize| match little_endian {
            true => (value as u32).to_le_bytes(),
            false => (value as u32).to_be_bytes(),
        };
        let entry = |tag: u16, kind: u16, count: usize, value: usize| {
            [&short(tag)[..], &short(kind), &long(count), &long(value)].concat()
        };
        // Directory at 8 with 4 entries (54 bytes), GPS at 62 with 1 entry (18), then the values.
        let (gps, values) = (62, 80);
        [
            if little_endian { b"II" } else { b"MM" }.as_slice(),
            &short(42),
            &long(8),
            &short(4),
            &entry(256, 4, 1, 77),
            &entry(272, 2, DEVICE.len(), values),
            &entry(273, 4, 1, values + DEVICE.len() + PLACE.len()),
            &entry(34853, 4, 1, gps),
            &long(0),
            &short(1),
            &entry(2, 2, PLACE.len(), values + DEVICE.len()),
            &long(0),
            DEVICE,
            PLACE,
            b"PICTUREDATA",
        ]
        .concat()
    }

    #[test]
    fn tiff_pictures_lose_the_camera_and_the_gps_directory() {
        for little_endian in [true, false] {
            let source = tiff(little_endian);
            let mut cleaned = source.clone();
            assert_eq!(
                overwrite_metadata("image/tiff", &mut cleaned),
                MetadataCleanup::Clean
            );
            assert_eq!(cleaned.len(), source.len());
            assert!(!holds(&cleaned, PLACE) && !holds(&cleaned, DEVICE));
            assert!(holds(&cleaned, b"PICTUREDATA"));
            // Two entries are left: the width and where the picture is.
            assert_eq!(cleaned[8..10], if little_endian { [2, 0] } else { [0, 2] });
            assert_eq!(cleaned[10..22], source[10..22]);
            assert_eq!(cleaned[22..34], source[34..46]);
            assert!(cleaned[34..80].iter().all(|byte| *byte == 0));
        }
    }

    #[test]
    fn damaged_files_are_never_a_problem() {
        let samples = [
            ("video/mp4", movie(b"isom", &[])),
            ("audio/mp4", movie(b"M4A ", &[])),
            ("image/avif", photo(b"avif")),
            ("image/tiff", tiff(true)),
        ];
        for (content_type, sample) in samples {
            for position in 0..sample.len() {
                for value in [0, 1, 0x7f, 0xff] {
                    let mut damaged = sample.clone();
                    damaged[position] = value;
                    overwrite_metadata(content_type, &mut damaged);
                    assert_eq!(damaged.len(), sample.len());
                }
                overwrite_metadata(content_type, &mut sample[..position].to_vec());
            }
        }
    }
}
