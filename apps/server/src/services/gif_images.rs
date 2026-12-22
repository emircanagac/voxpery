//! Reads the block structure of a GIF without decoding its pixels: enough to drop its metadata,
//! to tell whether it moves and to cut out its first frame.

const TRAILER: u8 = 0x3b;
const EXTENSION: u8 = 0x21;
const IMAGE: u8 = 0x2c;
const GRAPHIC_CONTROL: u8 = 0xf9;
const COMMENT: u8 = 0xfe;
const APPLICATION: u8 = 0xff;

pub struct Gif {
    pub frames: usize,
    /// The image without comments and application data (XMP, editor data), except the loop count.
    pub clean: Vec<u8>,
    /// The first frame as a GIF of its own.
    pub first_frame: Vec<u8>,
}

/// The end of a color table announced by a packed field, given where it starts.
fn color_table_end(packed: u8, start: usize) -> usize {
    if packed & 0x80 == 0 {
        start
    } else {
        start + 3 * (2 << (packed & 0x07))
    }
}

/// The position after a chain of data sub-blocks and its terminator.
fn sub_blocks_end(bytes: &[u8], mut pos: usize) -> Option<usize> {
    loop {
        let size = *bytes.get(pos)? as usize;
        pos += 1 + size;
        if size == 0 {
            return Some(pos);
        }
    }
}

/// `None` when the structure cannot be walked to the end or holds no image.
pub fn read_gif(bytes: &[u8]) -> Option<Gif> {
    if !bytes.starts_with(b"GIF87a") && !bytes.starts_with(b"GIF89a") {
        return None;
    }
    let head = bytes.get(..color_table_end(*bytes.get(10)?, 13))?;
    let mut clean = head.to_vec();
    let mut first_frame = head.to_vec();
    let mut frames = 0;
    let mut graphic_control: &[u8] = &[];
    let mut pos = head.len();
    // Some encoders leave the trailer out, so the end of the data ends the image too.
    while pos < bytes.len() && bytes[pos] != TRAILER {
        let start = pos;
        match bytes[pos] {
            EXTENSION => {
                let label = *bytes.get(pos + 1)?;
                pos = sub_blocks_end(bytes, pos + 2)?;
                let block = bytes.get(start..pos)?;
                if label == GRAPHIC_CONTROL {
                    graphic_control = block;
                }
                let is_loop_count = matches!(
                    block.get(3..14),
                    Some(b"NETSCAPE2.0") | Some(b"ANIMEXTS1.0")
                );
                if label != COMMENT && (label != APPLICATION || is_loop_count) {
                    clean.extend_from_slice(block);
                }
            }
            IMAGE => {
                // Descriptor, local color table, LZW code size, image data.
                let data = color_table_end(*bytes.get(pos + 9)?, pos + 10) + 1;
                pos = sub_blocks_end(bytes, data)?;
                let block = bytes.get(start..pos)?;
                if frames == 0 {
                    first_frame.extend_from_slice(graphic_control);
                    first_frame.extend_from_slice(block);
                }
                clean.extend_from_slice(block);
                frames += 1;
            }
            _ => return None,
        }
    }
    if frames == 0 {
        return None;
    }
    clean.push(TRAILER);
    first_frame.push(TRAILER);
    Some(Gif {
        frames,
        clean,
        first_frame,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const GRAPHIC: &[u8] = &[0x21, 0xf9, 4, 0, 10, 0, 0, 0];

    /// Header and a two-color global color table.
    fn head() -> Vec<u8> {
        [
            &b"GIF89a"[..],
            &[1, 0, 1, 0, 0x80, 0, 0],
            &[0, 0, 0, 255, 255, 255],
        ]
        .concat()
    }

    fn frame(pixel: u8) -> Vec<u8> {
        [
            &[0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0][..],
            &[2, 2, pixel, 0x01, 0],
        ]
        .concat()
    }

    fn application(name: &[u8], data: &[u8]) -> Vec<u8> {
        [&[0x21, 0xff, 11][..], name, &[data.len() as u8], data, &[0]].concat()
    }

    #[test]
    fn cuts_out_the_first_frame_and_drops_metadata() {
        let looping = application(b"NETSCAPE2.0", &[1, 0, 0]);
        let xmp = application(b"XMP DataXMP", b"GPS");
        let comment = [&[0x21, 0xfe, 6][..], b"Camera", &[0]].concat();
        let gif = [
            &head()[..],
            &looping,
            &xmp,
            &comment,
            GRAPHIC,
            &frame(0x44),
            GRAPHIC,
            &frame(0x4c),
            &[0x3b],
        ]
        .concat();
        let read = read_gif(&gif).unwrap();
        assert_eq!(read.frames, 2);
        assert_eq!(
            read.clean,
            [
                &head()[..],
                &looping,
                GRAPHIC,
                &frame(0x44),
                GRAPHIC,
                &frame(0x4c),
                &[0x3b]
            ]
            .concat()
        );
        assert_eq!(
            read.first_frame,
            [&head()[..], GRAPHIC, &frame(0x44), &[0x3b]].concat()
        );
        assert_eq!(read_gif(&read.first_frame).unwrap().frames, 1);
    }

    #[test]
    fn accepts_a_missing_trailer_and_a_local_color_table() {
        let mut local = frame(0x44);
        local[9] = 0x80;
        local.splice(10..10, [1, 2, 3, 4, 5, 6]);
        let read = read_gif(&[head(), local.clone()].concat()).unwrap();
        assert_eq!(read.frames, 1);
        assert_eq!(read.clean, [head(), local, vec![0x3b]].concat());
    }

    #[test]
    fn refuses_broken_images() {
        let whole = [head(), frame(0x44)].concat();
        for length in 0..whole.len() {
            assert!(read_gif(&whole[..length]).is_none(), "cut at {length}");
        }
        assert!(read_gif(b"GIF89a").is_none());
        assert!(read_gif(&[&head()[..], &[0x99], &frame(0x44)].concat()).is_none());
    }
}
