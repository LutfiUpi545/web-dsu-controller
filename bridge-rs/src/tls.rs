use std::io::{self, ErrorKind, Read, Write};
use std::net::{Shutdown, TcpStream};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use rustls::pki_types::{CertificateDer, PrivateKeyDer, PrivatePkcs8KeyDer};
use rustls::{ServerConfig, ServerConnection};

pub struct TlsBundle {
    pub config: Arc<ServerConfig>,
    pub cert_der: Vec<u8>,
}

pub fn build_self_signed_tls(primary_ip: &str) -> Result<TlsBundle, String> {
    let mut sans = vec!["localhost".to_string(), "127.0.0.1".to_string()];
    if !primary_ip.is_empty() && primary_ip != "127.0.0.1" {
        sans.push(primary_ip.to_string());
    }

    let ck = rcgen::generate_simple_self_signed(sans)
        .map_err(|e| format!("rcgen failed: {e}"))?;
    let cert_der = ck.cert.der().to_vec();
    let key_der = ck.key_pair.serialize_der();

    let provider = Arc::new(rustls::crypto::ring::default_provider());
    let cfg = ServerConfig::builder_with_provider(provider)
        .with_safe_default_protocol_versions()
        .map_err(|e| format!("rustls protocol versions failed: {e}"))?
        .with_no_client_auth()
        .with_single_cert(
            vec![CertificateDer::from(cert_der.clone())],
            PrivateKeyDer::Pkcs8(PrivatePkcs8KeyDer::from(key_der)),
        )
        .map_err(|e| format!("rustls config failed: {e}"))?;

    Ok(TlsBundle {
        config: Arc::new(cfg),
        cert_der,
    })
}

pub struct TlsState {
    tcp: TcpStream,
    conn: ServerConnection,
    closed: bool,
}

impl TlsState {
    fn flush_tls_out(&mut self) -> io::Result<()> {
        while self.conn.wants_write() {
            match self.conn.write_tls(&mut self.tcp) {
                Ok(0) => return Err(io::Error::new(ErrorKind::WriteZero, "tls write zero")),
                Ok(_) => {}
                Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                Err(e) => return Err(e),
            }
        }
        self.tcp.flush()
    }
}

#[derive(Clone)]
pub enum Transport {
    Plain(Arc<Mutex<TcpStream>>),
    Tls(Arc<Mutex<TlsState>>),
}

impl Transport {
    pub fn from_plain(tcp: TcpStream) -> Self {
        let _ = tcp.set_nodelay(true);
        Transport::Plain(Arc::new(Mutex::new(tcp)))
    }

    pub fn from_tls(tcp: TcpStream, cfg: Arc<ServerConfig>) -> io::Result<Self> {
        let _ = tcp.set_nodelay(true);
        let _ = tcp.set_read_timeout(Some(Duration::from_secs(5)));
        let mut conn = ServerConnection::new(cfg)
            .map_err(|e| io::Error::new(ErrorKind::Other, format!("tls new: {e}")))?;
        let mut tcp = tcp;
        while conn.is_handshaking() {
            conn.complete_io(&mut tcp)?;
        }
        // Short read timeout so concurrent WebSocket writer never starves behind reader
        let _ = tcp.set_read_timeout(Some(Duration::from_millis(25)));
        Ok(Transport::Tls(Arc::new(Mutex::new(TlsState {
            tcp,
            conn,
            closed: false,
        }))))
    }

    pub fn is_tls(&self) -> bool {
        matches!(self, Transport::Tls(_))
    }

    pub fn read_exact_blocking(&self, buf: &mut [u8]) -> io::Result<()> {
        let mut filled = 0;
        while filled < buf.len() {
            let n = self.read_some(&mut buf[filled..])?;
            if n == 0 {
                return Err(io::Error::new(ErrorKind::UnexpectedEof, "eof"));
            }
            filled += n;
        }
        Ok(())
    }

    pub fn read_some(&self, buf: &mut [u8]) -> io::Result<usize> {
        match self {
            Transport::Plain(arc) => {
                let mut g = arc.lock().map_err(|_| io::Error::other("poisoned"))?;
                loop {
                    match g.read(buf) {
                        Ok(n) => return Ok(n),
                        Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                        Err(e) => return Err(e),
                    }
                }
            }
            Transport::Tls(arc) => loop {
                {
                    let mut g = arc.lock().map_err(|_| io::Error::other("poisoned"))?;
                    let st = &mut *g;
                    if st.closed {
                        return Ok(0);
                    }
                    // 1. Drain any already-decrypted plaintext first
                    match st.conn.reader().read(buf) {
                        Ok(n) if n > 0 => return Ok(n),
                        Ok(_) => return Ok(0),
                        Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                        Err(e) => return Err(e),
                    }
                    // 2. Pull more encrypted bytes from the socket
                    let _ = st.flush_tls_out();
                    match st.conn.read_tls(&mut st.tcp) {
                        Ok(0) => return Ok(0),
                        Ok(_) => {
                            let state = st.conn.process_new_packets()
                                .map_err(|e| io::Error::new(ErrorKind::InvalidData, format!("tls: {e}")))?;
                            let _ = st.flush_tls_out();
                            if state.plaintext_bytes_to_read() > 0 {
                                match st.conn.reader().read(buf) {
                                    Ok(n) => return Ok(n),
                                    Err(e) if e.kind() == ErrorKind::WouldBlock => {}
                                    Err(e) => return Err(e),
                                }
                            }
                            if state.peer_has_closed() {
                                return Ok(0);
                            }
                        }
                        Err(e) if e.kind() == ErrorKind::WouldBlock || e.kind() == ErrorKind::TimedOut || e.kind() == ErrorKind::Interrupted => {
                            // Release lock briefly so concurrent WS writers can send freely
                        }
                        Err(e) => return Err(e),
                    }
                }
                thread::sleep(Duration::from_millis(2));
            },
        }
    }

    pub fn write_all_and_flush(&self, data: &[u8]) -> io::Result<()> {
        match self {
            Transport::Plain(arc) => {
                let mut g = arc.lock().map_err(|_| io::Error::other("poisoned"))?;
                g.write_all(data)?;
                g.flush()
            }
            Transport::Tls(arc) => {
                let mut g = arc.lock().map_err(|_| io::Error::other("poisoned"))?;
                let st = &mut *g;
                if st.closed {
                    return Err(io::Error::new(ErrorKind::BrokenPipe, "closed"));
                }
                // rustls buffers at most ~64 KB internally before write() returns Ok(0).
                // Flushing every 8 KB chunk guarantees large assets (e.g. 75 KB controller.js)
                // stream completely over TLS without WriteZero errors.
                for chunk in data.chunks(8192) {
                    st.conn.writer().write_all(chunk)?;
                    st.flush_tls_out()?;
                }
                Ok(())
            }
        }
    }

    pub fn close(&self) {
        match self {
            Transport::Plain(arc) => {
                if let Ok(g) = arc.lock() {
                    let _ = g.shutdown(Shutdown::Write);
                }
            }
            Transport::Tls(arc) => {
                if let Ok(mut g) = arc.lock() {
                    let st = &mut *g;
                    if !st.closed {
                        st.closed = true;
                        st.conn.send_close_notify();
                        let _ = st.flush_tls_out();
                        let _ = st.tcp.shutdown(Shutdown::Write);
                    }
                }
            }
        }
    }

    /// For plain HTTP/WS, clone the underlying TcpStream so reader & writer never share a mutex.
    pub fn split_for_ws(self) -> io::Result<(Transport, Transport)> {
        match self {
            Transport::Plain(arc) => {
                let cloned = {
                    let g = arc.lock().map_err(|_| io::Error::other("poisoned"))?;
                    g.try_clone()?
                };
                Ok((Transport::Plain(arc), Transport::Plain(Arc::new(Mutex::new(cloned)))))
            }
            Transport::Tls(arc) => Ok((Transport::Tls(Arc::clone(&arc)), Transport::Tls(arc))),
        }
    }
}
