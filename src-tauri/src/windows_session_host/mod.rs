//! Windows ConPTY를 GUI와 별도 프로세스에서 열어 앱 교체 중에도 유지한다.

mod client;
#[cfg(windows)]
mod security;
mod server;

use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, SocketAddrV4, TcpStream};
use std::path::Path;
use std::time::Duration;

use serde::{de::DeserializeOwned, Deserialize, Serialize};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::session::pty_factory::PtySpawnOptions;

#[cfg(windows)]
pub(crate) use client::Client;
#[cfg(windows)]
pub(crate) use security::can_host_sessions;
#[cfg(windows)]
pub(crate) use server::run;

#[cfg(windows)]
pub(crate) const DIR: &str = "windows-session-host";
const ENDPOINT: &str = "endpoint.json";
/// 호스트의 stderr와 앱 쪽 실패 기록이 함께 쌓인다.
#[cfg(windows)]
const LOG: &str = "host.log";
const IO_TIMEOUT: Duration = Duration::from_secs(5);
const MAX_FRAME: usize = 8 * 1024 * 1024;
// 버전 접두사가 설치 버전과 독립적이어야 업데이트 뒤에도 연결할 수 있다.
const PROTOCOL: &[u8] = b"agent-office/windows-session-host/1";

#[derive(Clone, Serialize, Deserialize)]
struct Endpoint {
    port: u16,
    token: [u8; 32],
}

impl Endpoint {
    fn load(dir: &Path) -> io::Result<Self> {
        decode(&std::fs::read(dir.join(ENDPOINT))?)
    }

    fn connect(&self) -> io::Result<TcpStream> {
        let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, self.port);
        let mut stream = TcpStream::connect_timeout(&addr.into(), IO_TIMEOUT)?;
        configure(&stream)?;
        let client_nonce = *Uuid::new_v4().as_bytes();
        stream.write_all(&client_nonce)?;
        let mut server_nonce = [0; 16];
        stream.read_exact(&mut server_nonce)?;
        verify(
            &mut stream,
            &self.proof(b"server", &client_nonce, &server_nonce),
        )?;
        stream.write_all(&self.proof(b"client", &client_nonce, &server_nonce))?;
        Ok(stream)
    }

    fn authenticate(&self, stream: &mut TcpStream) -> io::Result<()> {
        configure(stream)?;
        let mut client_nonce = [0; 16];
        stream.read_exact(&mut client_nonce)?;
        let server_nonce = *Uuid::new_v4().as_bytes();
        stream.write_all(&server_nonce)?;
        stream.write_all(&self.proof(b"server", &client_nonce, &server_nonce))?;
        verify(stream, &self.proof(b"client", &client_nonce, &server_nonce))
    }

    // 토큰은 사용자 로컬 데이터에만 둔다. 예전 포트를 다른 프로세스가
    // 재사용해도 새 서버임이 증명되기 전에는 명령과 환경을 보내지 않는다.
    fn proof(&self, role: &[u8; 6], client: &[u8; 16], server: &[u8; 16]) -> [u8; 32] {
        let mut hash = Sha256::new();
        hash.update(PROTOCOL);
        hash.update(self.token);
        hash.update(role);
        hash.update(client);
        hash.update(server);
        hash.finalize().into()
    }
}

#[cfg(windows)]
fn stamped(message: &str) -> String {
    format!(
        "{} agent-office: {message}\n",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S%:z")
    )
}

/// 호스트 폴더의 host.log에 한 줄 남긴다. GUI 앱의 stderr는 아무도 보지 않으므로
/// 호스트를 못 쓴 이유는 여기서 찾는다. 기록에 실패해도 호출자를 막지 않는다.
#[cfg(windows)]
pub(crate) fn log(dir: &Path, message: &str) {
    let line = stamped(message);
    eprint!("{line}");
    let _ = std::fs::create_dir_all(dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join(LOG))
    {
        let _ = file.write_all(line.as_bytes());
    }
}

fn verify(stream: &mut TcpStream, expected: &[u8; 32]) -> io::Result<()> {
    let mut actual = [0; 32];
    stream.read_exact(&mut actual)?;
    let mismatch = actual
        .iter()
        .zip(expected)
        .fold(0, |diff, (a, b)| diff | (a ^ b));
    if mismatch != 0 {
        return Err(io::Error::new(
            io::ErrorKind::PermissionDenied,
            "session host authentication failed",
        ));
    }
    Ok(())
}

fn configure(stream: &TcpStream) -> io::Result<()> {
    stream.set_nonblocking(false)?;
    stream.set_nodelay(true)?;
    stream.set_read_timeout(Some(IO_TIMEOUT))?;
    stream.set_write_timeout(Some(IO_TIMEOUT))
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct SessionInfo {
    pub agent_id: String,
    pub session_id: String,
    pub cwd: String,
    pub cleanup_paths: Vec<String>,
    pub cols: u16,
    pub rows: u16,
    pub pid: Option<u32>,
}

// UTF-16 코드 단위로 환경을 전달해 Windows OsString을 손실 없이 왕복한다.
type ParentEnv = Vec<(Vec<u16>, Vec<u16>)>;

#[derive(Serialize, Deserialize)]
enum Request {
    List,
    Spawn {
        info: SessionInfo,
        opts: PtySpawnOptions,
        parent_env: ParentEnv,
    },
    Attach {
        session_id: String,
    },
    Resize {
        session_id: String,
        cols: u16,
        rows: u16,
    },
    Kill {
        session_id: String,
    },
}

#[derive(Serialize, Deserialize)]
enum Response {
    Sessions(Vec<SessionInfo>),
    Attached(SessionInfo),
    Ok,
    Error(String),
}

fn write_json(stream: &mut TcpStream, value: &impl Serialize) -> io::Result<()> {
    write_frame(
        stream,
        &serde_json::to_vec(value).map_err(io::Error::other)?,
    )
}

fn read_json<T: DeserializeOwned>(stream: &mut TcpStream) -> io::Result<T> {
    decode(&read_frame(stream)?)
}

fn decode<T: DeserializeOwned>(bytes: &[u8]) -> io::Result<T> {
    serde_json::from_slice(bytes).map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
}

fn write_frame(stream: &mut TcpStream, bytes: &[u8]) -> io::Result<()> {
    check_len(bytes.len())?;
    stream.write_all(&(bytes.len() as u32).to_le_bytes())?;
    stream.write_all(bytes)
}

fn read_frame(stream: &mut TcpStream) -> io::Result<Vec<u8>> {
    let mut prefix = [0; 4];
    stream.read_exact(&mut prefix)?;
    let len = u32::from_le_bytes(prefix) as usize;
    check_len(len)?;
    let mut bytes = vec![0; len];
    stream.read_exact(&mut bytes)?;
    Ok(bytes)
}

fn check_len(len: usize) -> io::Result<()> {
    if len > MAX_FRAME {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "session host frame too large",
        ));
    }
    Ok(())
}
