use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, TcpListener, TcpStream};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use parking_lot::{Condvar, Mutex};

use crate::session::pty_factory::{
    ExitOutcome, PortablePtyFactory, PtyControl, PtySpawnOptions, SpawnedPty,
};

use super::{
    read_json, write_frame, write_json, Endpoint, ParentEnv, Request, Response, SessionInfo,
    ENDPOINT,
};

const OUTPUT_HISTORY: usize = 2 * 1024 * 1024;
const CHUNK_SIZE: usize = 8192;

#[cfg(windows)]
pub(crate) fn run(dir: &Path) -> i32 {
    if !super::can_host_sessions() {
        eprint!("{}", super::stamped("Windows session host requires a standard user token"));
        return 1;
    }
    match serve(dir, Duration::from_secs(30)) {
        Ok(()) => 0,
        Err(error) => {
            eprint!("{}", super::stamped(&format!("Windows session host: {error}")));
            1
        }
    }
}

pub(super) fn serve(dir: &Path, idle_timeout: Duration) -> io::Result<()> {
    let lock = OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(false)
        .open(dir.join("host.lock"))?;
    lock.try_lock().map_err(io::Error::other)?;

    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0))?;
    listener.set_nonblocking(true)?;
    let mut token = [0; 32];
    for chunk in token.chunks_exact_mut(16) {
        chunk.copy_from_slice(uuid::Uuid::new_v4().as_bytes());
    }
    let endpoint = Endpoint {
        port: listener.local_addr()?.port(),
        token,
    };
    let file = dir.join(ENDPOINT);
    let bytes = serde_json::to_vec(&endpoint).map_err(io::Error::other)?;
    #[cfg(windows)]
    super::security::publish_endpoint(&file, &bytes)?;
    #[cfg(not(windows))]
    crate::persistence::durable::write_atomic(&file, &bytes)?;
    let host = Arc::new(Host::default());
    let mut active_at = Instant::now();
    let result = loop {
        match listener.accept() {
            Ok((stream, _)) => {
                active_at = Instant::now();
                let host = host.clone();
                let endpoint = endpoint.clone();
                std::thread::spawn(move || {
                    let _ = host.handle(&endpoint, stream);
                });
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                if !host.sessions.lock().is_empty() {
                    active_at = Instant::now();
                }
                if active_at.elapsed() >= idle_timeout {
                    break Ok(());
                }
                std::thread::sleep(Duration::from_millis(15));
            }
            Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
            Err(error) => break Err(error),
        }
    };
    let _ = fs::remove_file(file);
    result
}

#[derive(Default)]
struct Host {
    // 생성 순서대로 저장해 재시작 도중 앱이 끊겨 교체 전 셸이 남아도 최신 셸부터 찾는다.
    sessions: Mutex<Vec<Arc<Session>>>,
}

impl Host {
    fn handle(self: &Arc<Self>, endpoint: &Endpoint, mut stream: TcpStream) -> io::Result<()> {
        endpoint.authenticate(&mut stream)?;
        let request = read_json(&mut stream)?;
        let result = match request {
            Request::List => {
                let sessions = self
                    .sessions
                    .lock()
                    .iter()
                    .rev()
                    .filter(|session| !session.stopping.load(Ordering::Acquire))
                    .map(|session| session.info.lock().clone())
                    .collect();
                return write_json(&mut stream, &Response::Sessions(sessions));
            }
            Request::Spawn {
                info,
                opts,
                parent_env,
            } => self
                .spawn(info, opts, parent_env)
                .and_then(|session| session.attach(&mut stream, false)),
            Request::Attach { session_id } => self
                .find(&session_id)
                .and_then(|session| session.attach(&mut stream, true)),
            Request::Resize {
                session_id,
                cols,
                rows,
            } => self
                .find(&session_id)
                .and_then(|session| session.resize(cols, rows))
                .and_then(|()| write_json(&mut stream, &Response::Ok)),
            Request::Kill { session_id } => self
                .find(&session_id)
                .and_then(|session| session.kill())
                .and_then(|()| write_json(&mut stream, &Response::Ok)),
        };
        if let Err(error) = result {
            write_json(&mut stream, &Response::Error(error.to_string()))?;
        }
        Ok(())
    }

    fn find(&self, id: &str) -> io::Result<Arc<Session>> {
        self.sessions
            .lock()
            .iter()
            .find(|session| {
                !session.stopping.load(Ordering::Acquire) && session.info.lock().session_id == id
            })
            .cloned()
            .ok_or_else(session_missing)
    }

    fn spawn(
        self: &Arc<Self>,
        mut info: SessionInfo,
        opts: PtySpawnOptions,
        env: ParentEnv,
    ) -> io::Result<Arc<Session>> {
        let mut sessions = self.sessions.lock();
        if sessions
            .iter()
            .any(|session| session.info.lock().session_id == info.session_id)
        {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "session id already in use",
            ));
        }
        let SpawnedPty {
            mut reader,
            writer,
            control,
            waiter,
            reader_interrupt,
            ..
        } = spawn_pty(opts, env)?;
        info.pid = control.process_id();
        let session = Arc::new(Session {
            info: Mutex::new(info),
            control: Mutex::new(Some(control)),
            writer: Mutex::new(writer),
            stopping: AtomicBool::new(false),
            output: Mutex::new(Output::default()),
            output_ready: Condvar::new(),
        });
        sessions.push(session.clone());

        let reading = session.clone();
        let reader = std::thread::spawn(move || {
            // Unix 테스트의 poll reader는 인터럽트 파이프의 쓰기 끝도 유지한다.
            let _keep_reader_open = reader_interrupt;
            let mut buf = [0; CHUNK_SIZE];
            while let Ok(n) = reader.read(&mut buf) {
                if n == 0 {
                    break;
                }
                let mut output = reading.output.lock();
                while output.attached.as_ref().is_some_and(|(_, cursor)| {
                    output.end - cursor + n as u64 > OUTPUT_HISTORY as u64
                }) {
                    // 붙어 있는 앱에는 출력을 빠짐없이 전달한다. 앱이 떨어지면
                    // 다시 읽기 속도를 제한하지 않고 최근 출력만 보관한다.
                    reading.output_ready.wait(&mut output);
                }
                output.push(&buf[..n]);
                reading.output_ready.notify_all();
            }
        });
        let waiting = session.clone();
        let host = self.clone();
        std::thread::spawn(move || {
            let exit = waiter.wait();
            waiting.stopping.store(true, Ordering::Release);
            // ClosePseudoConsole은 남은 출력이 읽힐 때까지 대기할 수 있다.
            let control = waiting.control.lock().take();
            drop(control);
            let _ = reader.join();
            waiting.output.lock().exit = Some(exit);
            waiting.output_ready.notify_all();
            for path in &waiting.info.lock().cleanup_paths {
                let _ = fs::remove_file(path);
            }
            host.sessions
                .lock()
                .retain(|session| !Arc::ptr_eq(session, &waiting));
        });
        Ok(session)
    }
}

fn spawn_pty(opts: PtySpawnOptions, env: ParentEnv) -> io::Result<SpawnedPty> {
    #[cfg(windows)]
    {
        use std::ffi::OsString;
        use std::os::windows::ffi::OsStringExt;
        PortablePtyFactory.spawn_with_parent_env(
            opts,
            env.into_iter()
                .map(|(key, value)| (OsString::from_wide(&key), OsString::from_wide(&value))),
        )
    }
    #[cfg(not(windows))]
    {
        use crate::session::pty_factory::PtyFactory;
        let _ = env;
        PortablePtyFactory.spawn(opts)
    }
}

fn session_missing() -> io::Error {
    io::Error::new(io::ErrorKind::NotFound, "session is no longer running")
}

struct Session {
    info: Mutex<SessionInfo>,
    control: Mutex<Option<Arc<dyn PtyControl>>>,
    writer: Mutex<Box<dyn Write + Send>>,
    stopping: AtomicBool,
    output: Mutex<Output>,
    output_ready: Condvar,
}

impl Session {
    fn resize(&self, cols: u16, rows: u16) -> io::Result<()> {
        let control = self.control.lock();
        control
            .as_ref()
            .ok_or_else(session_missing)?
            .resize(cols, rows)?;
        let mut info = self.info.lock();
        info.cols = cols;
        info.rows = rows;
        Ok(())
    }

    fn kill(&self) -> io::Result<()> {
        let control = self.control.lock();
        control.as_ref().ok_or_else(session_missing)?.kill()?;
        self.stopping.store(true, Ordering::Release);
        Ok(())
    }

    fn attach(self: &Arc<Self>, stream: &mut TcpStream, replay: bool) -> io::Result<()> {
        let lease = Arc::new(());
        let history = {
            let mut output = self.output.lock();
            let (history, cursor) = if replay {
                (output.bytes.iter().copied().collect(), output.end)
            } else {
                (Vec::new(), output.end - output.bytes.len() as u64)
            };
            output.attached = Some((lease.clone(), cursor));
            history
        };
        self.output_ready.notify_all();
        let result = self.attach_stream(stream, &lease, &history);
        self.release(&lease);
        if result.is_err() && !replay {
            let _ = self.kill();
        }
        result
    }

    fn attach_stream(
        &self,
        stream: &mut TcpStream,
        lease: &Arc<()>,
        history: &[u8],
    ) -> io::Result<()> {
        stream.set_read_timeout(None)?;
        let mut output_stream = stream.try_clone()?;
        write_json(stream, &Response::Attached(self.info.lock().clone()))?;
        write_frame(stream, history)?;

        std::thread::scope(|scope| {
            scope.spawn(|| {
                let result = self.send_output(&mut output_stream, lease);
                self.release(lease);
                let _ = output_stream.shutdown(if result.is_ok() {
                    Shutdown::Write
                } else {
                    Shutdown::Both
                });
            });
            let mut buf = [0; CHUNK_SIZE];
            while let Ok(n) = stream.read(&mut buf) {
                if n == 0 || self.writer.lock().write_all(&buf[..n]).is_err() {
                    break;
                }
            }
            self.release(lease);
            let _ = stream.shutdown(Shutdown::Both);
        });
        Ok(())
    }

    fn release(&self, lease: &Arc<()>) {
        let mut output = self.output.lock();
        if output
            .attached
            .as_ref()
            .is_some_and(|(current, _)| Arc::ptr_eq(current, lease))
        {
            output.attached = None;
            self.output_ready.notify_all();
        }
    }

    fn send_output(&self, stream: &mut TcpStream, lease: &Arc<()>) -> io::Result<()> {
        loop {
            let mut output = self.output.lock();
            let Some((current, cursor)) = &output.attached else {
                return Ok(());
            };
            if !Arc::ptr_eq(current, lease) {
                return Ok(());
            }
            let cursor = *cursor;
            if cursor == output.end {
                if let Some(exit) = output.exit {
                    drop(output);
                    write_frame(stream, &[])?;
                    return write_json(stream, &(exit.exit_code, exit.signal));
                }
                self.output_ready.wait(&mut output);
                continue;
            }
            let start = output.end - output.bytes.len() as u64;
            let offset = (cursor - start) as usize;
            let chunk: Vec<_> = output
                .bytes
                .range(offset..)
                .take(CHUNK_SIZE)
                .copied()
                .collect();
            if let Some((_, cursor)) = &mut output.attached {
                *cursor += chunk.len() as u64;
            }
            drop(output);
            self.output_ready.notify_all();
            write_frame(stream, &chunk)?;
        }
    }
}

#[derive(Default)]
struct Output {
    bytes: VecDeque<u8>,
    end: u64,
    attached: Option<(Arc<()>, u64)>,
    exit: Option<ExitOutcome>,
}

impl Output {
    fn push(&mut self, data: &[u8]) {
        let overflow = (self.bytes.len() + data.len()).saturating_sub(OUTPUT_HISTORY);
        self.bytes.drain(..overflow);
        self.bytes.extend(data);
        self.end += data.len() as u64;
    }
}
