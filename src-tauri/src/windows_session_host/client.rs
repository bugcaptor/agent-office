use std::io::{self, Cursor, Read};
use std::net::{Shutdown, TcpStream};
use std::path::Path;
use std::sync::{mpsc, Arc};

use crate::session::pty_factory::{ExitOutcome, PtyControl, PtyWaiter, SpawnedPty};

use super::{read_frame, read_json, write_json, Endpoint, Request, Response, SessionInfo};

pub(crate) struct Client(Endpoint);

impl Client {
    pub(crate) fn open(dir: &Path) -> io::Result<Self> {
        Endpoint::load(dir).map(Self)
    }

    #[cfg(windows)]
    pub(crate) fn connect_or_start(dir: &Path) -> io::Result<Self> {
        use std::fs::{self, OpenOptions};
        use std::os::windows::process::CommandExt;
        use std::process::{Command, Stdio};
        use std::time::{Duration, Instant};

        fs::create_dir_all(dir)?;
        let launch = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(dir.join("launcher.lock"))?;
        launch.lock()?;
        if let Ok(client) = Self::open(dir) {
            if client.list().is_ok() {
                return Ok(client);
            }
        }

        // 설치 프로그램이 덮어쓸 exe와 호스트가 실행할 복사본의 경로·이름을 분리한다.
        const PREFIX: &str = "session-host-";
        for item in fs::read_dir(dir)?.flatten() {
            let name = item.file_name();
            if name
                .to_str()
                .is_some_and(|name| name.starts_with(PREFIX) && name.ends_with(".exe"))
            {
                let _ = fs::remove_file(item.path());
            }
        }
        let exe = dir.join(format!("{PREFIX}{}.exe", uuid::Uuid::new_v4()));
        fs::copy(std::env::current_exe()?, &exe)?;
        let log = OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join(super::LOG))?;
        const DETACHED_PROCESS: u32 = 0x0000_0008;
        let mut child = Command::new(&exe)
            .arg("--windows-session-host")
            .arg(dir)
            .current_dir(dir)
            .creation_flags(DETACHED_PROCESS)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::from(log))
            .spawn()?;

        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if let Ok(client) = Self::open(dir) {
                if client.list().is_ok() {
                    return Ok(client);
                }
            }
            if let Some(status) = child.try_wait()? {
                return Err(io::Error::other(format!(
                    "Windows session host exited: {status}"
                )));
            }
            if Instant::now() >= deadline {
                return Err(io::Error::new(
                    io::ErrorKind::TimedOut,
                    "Windows session host did not start",
                ));
            }
            std::thread::sleep(Duration::from_millis(30));
        }
    }

    fn request(&self, request: Request) -> io::Result<(TcpStream, Response)> {
        let mut stream = self.0.connect()?;
        write_json(&mut stream, &request)?;
        match read_json(&mut stream)? {
            Response::Error(message) => Err(io::Error::other(message)),
            response => Ok((stream, response)),
        }
    }

    pub(crate) fn list(&self) -> io::Result<Vec<SessionInfo>> {
        match self.request(Request::List)?.1 {
            Response::Sessions(sessions) => Ok(sessions),
            _ => Err(unexpected_response()),
        }
    }

    #[cfg(windows)]
    pub(crate) fn spawn(
        &self,
        info: SessionInfo,
        opts: crate::session::pty_factory::PtySpawnOptions,
    ) -> io::Result<SpawnedPty> {
        use std::os::windows::ffi::OsStrExt;
        let parent_env = std::env::vars_os()
            .map(|(key, value)| (key.encode_wide().collect(), value.encode_wide().collect()))
            .collect();
        self.attach_request(Request::Spawn {
            info,
            opts,
            parent_env,
        })
        .map(|(_, pty, _)| pty)
    }

    pub(crate) fn attach(
        &self,
        session_id: &str,
    ) -> io::Result<(SessionInfo, SpawnedPty, Vec<u8>)> {
        self.attach_request(Request::Attach {
            session_id: session_id.into(),
        })
    }

    fn attach_request(&self, request: Request) -> io::Result<(SessionInfo, SpawnedPty, Vec<u8>)> {
        let (mut stream, response) = self.request(request)?;
        let Response::Attached(info) = response else {
            return Err(unexpected_response());
        };
        let history = read_frame(&mut stream)?;
        stream.set_read_timeout(None)?;
        let (exit_tx, exit_rx) = mpsc::channel();
        let pty = SpawnedPty {
            writer: Box::new(stream.try_clone()?),
            reader: Box::new(RemoteReader {
                stream,
                pending: Cursor::new(Vec::new()),
                exit: Some(exit_tx),
            }),
            control: Arc::new(RemoteControl {
                client: Self(self.0.clone()),
                session_id: info.session_id.clone(),
                pid: info.pid,
            }),
            waiter: Box::new(RemoteWaiter(exit_rx)),
            reader_interrupt: None,
            handoff: None,
        };
        Ok((info, pty, history))
    }

    pub(crate) fn kill(&self, session_id: &str) -> io::Result<()> {
        self.control(Request::Kill {
            session_id: session_id.into(),
        })
    }

    fn control(&self, request: Request) -> io::Result<()> {
        match self.request(request)?.1 {
            Response::Ok => Ok(()),
            _ => Err(unexpected_response()),
        }
    }
}

fn unexpected_response() -> io::Error {
    io::Error::new(
        io::ErrorKind::InvalidData,
        "unexpected session host response",
    )
}

struct RemoteControl {
    client: Client,
    session_id: String,
    pid: Option<u32>,
}

impl PtyControl for RemoteControl {
    fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        self.client.control(Request::Resize {
            session_id: self.session_id.clone(),
            cols,
            rows,
        })
    }

    fn kill(&self) -> io::Result<()> {
        self.client.kill(&self.session_id)
    }

    fn process_id(&self) -> Option<u32> {
        self.pid
    }

    #[cfg(windows)]
    fn survives_app_exit(&self) -> bool {
        true
    }
}

struct RemoteReader {
    stream: TcpStream,
    pending: Cursor<Vec<u8>>,
    exit: Option<mpsc::Sender<ExitOutcome>>,
}

impl Read for RemoteReader {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        let n = self.pending.read(buf)?;
        if n != 0 || buf.is_empty() || self.exit.is_none() {
            return Ok(n);
        }
        let frame = read_frame(&mut self.stream)?;
        if frame.is_empty() {
            let (exit_code, signal) = read_json(&mut self.stream)?;
            if let Some(exit) = self.exit.take() {
                let _ = exit.send(ExitOutcome { exit_code, signal });
            }
            return Ok(0);
        }
        self.pending = Cursor::new(frame);
        self.pending.read(buf)
    }
}

impl Drop for RemoteReader {
    fn drop(&mut self) {
        let _ = self.stream.shutdown(Shutdown::Both);
    }
}

struct RemoteWaiter(mpsc::Receiver<ExitOutcome>);

impl PtyWaiter for RemoteWaiter {
    fn wait(self: Box<Self>) -> ExitOutcome {
        self.0.recv().unwrap_or(ExitOutcome {
            exit_code: None,
            signal: None,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::session::pty_factory::PtySpawnOptions;
    use std::io::Write;
    use std::time::{Duration, Instant};

    fn shell() -> (String, Vec<String>, &'static str, &'static str) {
        if cfg!(windows) {
            (
                "cmd.exe".into(),
                vec!["/d".into(), "/q".into()],
                "set AO_STATE=retained\recho %AO_STATE%-before & ping -n 2 127.0.0.1 >nul & echo %AO_STATE%-while-closed & type nul > output.ready\r",
                "echo %AO_STATE%-after\r",
            )
        } else {
            (
                "/bin/sh".into(),
                vec!["-i".into()],
                "AO_STATE=retained; printf '\\n%s-before\\n' \"$AO_STATE\"; sleep 1; printf '\\n%s-while-closed\\n' \"$AO_STATE\"; : > output.ready\n",
                "printf '\\n%s-after\\n' \"$AO_STATE\"\n",
            )
        }
    }

    fn read_until(mut pty: SpawnedPty, marker: &'static str) -> SpawnedPty {
        let (tx, rx) = mpsc::channel();
        std::thread::spawn(move || {
            let mut text = Vec::new();
            let mut buf = [0; 1024];
            loop {
                let n = pty.reader.read(&mut buf).expect("read terminal output");
                assert_ne!(n, 0, "terminal output ended before {marker}");
                text.extend_from_slice(&buf[..n]);
                if String::from_utf8_lossy(&text).contains(marker) {
                    tx.send(pty).ok().unwrap();
                    return;
                }
            }
        });
        rx.recv_timeout(Duration::from_secs(10))
            .unwrap_or_else(|_| panic!("missing terminal output: {marker}"))
    }

    #[test]
    fn reconnect_keeps_the_same_shell_history_and_controls() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().to_owned();
        let host =
            std::thread::spawn(move || super::super::server::serve(&dir, Duration::from_secs(2)));
        let deadline = Instant::now() + Duration::from_secs(10);
        let client = loop {
            if let Ok(client) = Client::open(temp.path()) {
                break client;
            }
            assert!(
                Instant::now() < deadline && !host.is_finished(),
                "host did not start"
            );
            std::thread::sleep(Duration::from_millis(15));
        };
        let (shell, args, before, after) = shell();
        let cwd = temp.path().display().to_string();
        let opts = PtySpawnOptions {
            shell,
            args,
            cols: 80,
            rows: 24,
            cwd: cwd.clone(),
            env: Vec::new(),
        };
        let artifact = temp.path().join("observer.json");
        std::fs::write(&artifact, "{}").unwrap();
        let info = SessionInfo {
            agent_id: "character".into(),
            session_id: "original".into(),
            cwd,
            cols: 80,
            rows: 24,
            cleanup_paths: vec![artifact.display().to_string()],
            pid: None,
        };
        #[cfg(windows)]
        let mut first = client.spawn(info, opts).unwrap();
        #[cfg(not(windows))]
        let (_, mut first, _) = client
            .attach_request(Request::Spawn {
                info,
                opts,
                parent_env: Vec::new(),
            })
            .unwrap();
        let pid = first.control.process_id().expect("child pid");
        first.control.resize(100, 35).unwrap();
        first.writer.write_all(before.as_bytes()).unwrap();
        drop(read_until(first, "retained-before"));

        let deadline = Instant::now() + Duration::from_secs(10);
        while !temp.path().join("output.ready").exists() {
            assert!(
                Instant::now() < deadline,
                "shell did not run while detached"
            );
            std::thread::sleep(Duration::from_millis(15));
        }
        let client = Client::open(temp.path()).unwrap();
        assert_eq!(client.list().unwrap()[0].session_id, "original");
        let (restored, mut next, history) = client.attach("original").unwrap();
        assert_eq!(restored.pid, Some(pid));
        assert_eq!((restored.cols, restored.rows), (100, 35));
        assert!(String::from_utf8_lossy(&history).contains("retained-before"));
        if !String::from_utf8_lossy(&history).contains("retained-while-closed") {
            next = read_until(next, "retained-while-closed");
        }
        next.writer.write_all(after.as_bytes()).unwrap();
        let mut next = read_until(next, "retained-after");
        next.control.kill().unwrap();
        next.reader.read_to_end(&mut Vec::new()).unwrap();
        assert!(next.waiter.wait().exit_code.is_some());
        assert!(client.list().unwrap().is_empty());
        host.join().unwrap().unwrap();
        assert!(!artifact.exists());
    }

    #[test]
    fn rejects_an_endpoint_with_the_wrong_token() {
        let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let endpoint = Endpoint {
                port,
                token: [1; 32],
            };
            assert!(endpoint.authenticate(&mut stream).is_err());
        });
        let stale_endpoint = Endpoint {
            port,
            token: [2; 32],
        };
        assert_eq!(
            stale_endpoint.connect().unwrap_err().kind(),
            io::ErrorKind::PermissionDenied
        );
        server.join().unwrap();
    }
}
