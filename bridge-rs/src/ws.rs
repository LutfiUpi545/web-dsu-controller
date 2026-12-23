use std::io;

use crate::tls::Transport;

const WS_GUID: &str = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

fn sha1(input: &[u8]) -> [u8; 20] {
    let mut h0: u32 = 0x67452301;
    let mut h1: u32 = 0xEFCDAB89;
    let mut h2: u32 = 0x98BADCFE;
    let mut h3: u32 = 0x10325476;
    let mut h4: u32 = 0xC3D2E1F0;

    let bit_len = (input.len() as u64) * 8;
    let mut msg = input.to_vec();
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 80];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([
                chunk[i * 4],
                chunk[i * 4 + 1],
                chunk[i * 4 + 2],
                chunk[i * 4 + 3],
            ]);
        }
        for i in 16..80 {
            w[i] = (w[i - 3] ^ w[i - 8] ^ w[i - 14] ^ w[i - 16]).rotate_left(1);
        }
        let (mut a, mut b, mut c, mut d, mut e) = (h0, h1, h2, h3, h4);
        for (i, &wi) in w.iter().enumerate() {
            let (f, k) = match i {
                0..=19 => ((b & c) | ((!b) & d), 0x5A827999),
                20..=39 => (b ^ c ^ d, 0x6ED9EBA1),
                40..=59 => ((b & c) | (b & d) | (c & d), 0x8F1BBCDC),
                _ => (b ^ c ^ d, 0xCA62C1D6),
            };
            let temp = a
                .rotate_left(5)
                .wrapping_add(f)
                .wrapping_add(e)
                .wrapping_add(k)
                .wrapping_add(wi);
            e = d;
            d = c;
            c = b.rotate_left(30);
            b = a;
            a = temp;
        }
        h0 = h0.wrapping_add(a);
        h1 = h1.wrapping_add(b);
        h2 = h2.wrapping_add(c);
        h3 = h3.wrapping_add(d);
        h4 = h4.wrapping_add(e);
    }

    let mut out = [0u8; 20];
    out[0..4].copy_from_slice(&h0.to_be_bytes());
    out[4..8].copy_from_slice(&h1.to_be_bytes());
    out[8..12].copy_from_slice(&h2.to_be_bytes());
    out[12..16].copy_from_slice(&h3.to_be_bytes());
    out[16..20].copy_from_slice(&h4.to_be_bytes());
    out
}

fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(n & 63) as usize] as char } else { '=' });
    }
    out
}

pub fn compute_accept_key(client_key: &str) -> String {
    let mut combined = String::with_capacity(client_key.len() + WS_GUID.len());
    combined.push_str(client_key.trim());
    combined.push_str(WS_GUID);
    base64_encode(&sha1(combined.as_bytes()))
}

#[derive(Clone)]
pub struct WsSender {
    transport: Transport,
}

impl WsSender {
    pub fn send_text(&self, text: &str) -> io::Result<()> {
        self.send_frame(0x01, text.as_bytes())
    }

    pub fn send_frame(&self, opcode: u8, payload: &[u8]) -> io::Result<()> {
        let len = payload.len();
        let mut frame = Vec::with_capacity(10 + len);
        if len < 126 {
            frame.push(0x80 | opcode);
            frame.push(len as u8);
        } else if len < 65536 {
            frame.push(0x80 | opcode);
            frame.push(126);
            frame.extend_from_slice(&(len as u16).to_be_bytes());
        } else {
            frame.push(0x80 | opcode);
            frame.push(127);
            frame.extend_from_slice(&(len as u64).to_be_bytes());
        }
        frame.extend_from_slice(payload);
        self.transport.write_all_and_flush(&frame)
    }

    pub fn close(&self) {
        let _ = self.send_frame(0x08, &[]);
        self.transport.close();
    }
}

pub struct WsReader {
    transport: Transport,
    sender: WsSender,
    prebuf: Vec<u8>,
    prepos: usize,
}

pub fn split_ws(transport: Transport, leftover: Vec<u8>) -> io::Result<(WsReader, WsSender)> {
    let (r_tx, w_tx) = transport.split_for_ws()?;
    let sender = WsSender { transport: w_tx };
    let reader = WsReader {
        transport: r_tx,
        sender: sender.clone(),
        prebuf: leftover,
        prepos: 0,
    };
    Ok((reader, sender))
}

impl WsReader {
    fn read_exact(&mut self, dst: &mut [u8]) -> io::Result<()> {
        let mut off = 0;
        if self.prepos < self.prebuf.len() {
            let avail = (self.prebuf.len() - self.prepos).min(dst.len());
            dst[..avail].copy_from_slice(&self.prebuf[self.prepos..self.prepos + avail]);
            self.prepos += avail;
            off += avail;
            if self.prepos >= self.prebuf.len() {
                self.prebuf.clear();
                self.prepos = 0;
            }
        }
        if off < dst.len() {
            self.transport.read_exact_blocking(&mut dst[off..])?;
        }
        Ok(())
    }

    pub fn read_text(&mut self) -> io::Result<Option<String>> {
        let mut frag: Vec<u8> = Vec::new();
        loop {
            let mut hdr = [0u8; 2];
            match self.read_exact(&mut hdr) {
                Ok(()) => {}
                Err(e) if e.kind() == io::ErrorKind::UnexpectedEof => return Ok(None),
                Err(e) => return Err(e),
            }
            let fin = (hdr[0] & 0x80) != 0;
            let opcode = hdr[0] & 0x0f;
            let masked = (hdr[1] & 0x80) != 0;
            let mut len = (hdr[1] & 0x7f) as u64;

            if len == 126 {
                let mut ext = [0u8; 2];
                self.read_exact(&mut ext)?;
                len = u16::from_be_bytes(ext) as u64;
            } else if len == 127 {
                let mut ext = [0u8; 8];
                self.read_exact(&mut ext)?;
                len = u64::from_be_bytes(ext);
                if len > 1024 * 1024 {
                    return Err(io::Error::new(io::ErrorKind::InvalidData, "frame too large"));
                }
            }

            let mut mask = [0u8; 4];
            if masked {
                self.read_exact(&mut mask)?;
            }

            let mut payload = vec![0u8; len as usize];
            if len > 0 {
                self.read_exact(&mut payload)?;
            }
            if masked {
                for (i, b) in payload.iter_mut().enumerate() {
                    *b ^= mask[i & 3];
                }
            }

            match opcode {
                0x08 => return Ok(None),
                0x09 => {
                    let _ = self.sender.send_frame(0x0a, &payload);
                }
                0x0a => {}
                0x01 | 0x02 => {
                    if fin {
                        return Ok(Some(String::from_utf8_lossy(&payload).into_owned()));
                    }
                    frag = payload;
                }
                0x00 => {
                    frag.extend_from_slice(&payload);
                    if fin {
                        let full = std::mem::take(&mut frag);
                        return Ok(Some(String::from_utf8_lossy(&full).into_owned()));
                    }
                }
                _ => {}
            }
        }
    }
}
