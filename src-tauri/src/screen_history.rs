//! Everything nebula still holds of a session's output, for a screen that the
//! end of it (TailOutput, 64 KB at most) no longer adds up to. A full-screen
//! CLI redraws only what changes, so a permission prompt after many alike has
//! its question and choices drawn once, long before that end.
//!
//! Only an Attach gives it, so this makes one on a connection of its own, at
//! the size the terminal already has, and lets go. When nebula no longer has
//! all of it, that attach also makes the CLI draw its screen again: a phone,
//! maybe on a slow link, asks for only the `end` of such a one, since what it
//! reads the screen from is that drawing.

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use nebula_core::codec::{read_frame, write_frame};
use nebula_core::{ClientRequest, OutputTail, ServerEvent, SessionRef};
use serde::Serialize;
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};

const WAIT: Duration = Duration::from_secs(5);

#[derive(Debug, Serialize)]
pub struct History {
    cols: u16,
    rows: u16,
    /// Where `data` ends in all the session has printed.
    end_seq: u64,
    data: String,
}

/// None for a session with no live terminal: attaching would start it.
#[tauri::command]
pub async fn screen_history(
    session: SessionRef,
    end: Option<usize>,
) -> Result<Option<History>, String> {
    let read = async {
        let (mut stream, _) = crate::daemon::dial().await?;
        history(&mut stream, session, end).await
    };
    tokio::time::timeout(WAIT, read)
        .await
        .map_err(|_| "nebula didn't answer in time".to_string())?
}

async fn tail<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    session: &SessionRef,
) -> Result<Option<OutputTail>, String> {
    let ask = ClientRequest::TailOutput {
        req_id: 1,
        session: session.clone(),
        max_bytes: 1,
        after_seq: None,
    };
    write_frame(stream, &ask).await.map_err(|e| e.to_string())?;
    loop {
        if let ServerEvent::OutputTail { tail, .. } = next(stream).await? {
            return Ok(tail);
        }
    }
}

async fn next<S: AsyncRead + Unpin>(stream: &mut S) -> Result<ServerEvent, String> {
    read_frame(stream)
        .await
        .map_err(|e| e.to_string())?
        .ok_or_else(|| "The daemon closed the connection.".to_string())
}

async fn history<S: AsyncRead + AsyncWrite + Unpin>(
    stream: &mut S,
    session: SessionRef,
    end: Option<usize>,
) -> Result<Option<History>, String> {
    let Some(OutputTail { cols, rows, .. }) = tail(stream, &session).await? else {
        return Ok(None);
    };
    let attach = ClientRequest::Attach {
        session: session.clone(),
        from_seq: None,
        cols,
        rows,
    };
    write_frame(stream, &attach)
        .await
        .map_err(|e| e.to_string())?;
    let got = loop {
        match next(stream).await? {
            ServerEvent::Scrollback { base_seq, data, .. } => {
                // From the start, it's all needed: nothing is drawn again.
                let from = match end {
                    Some(end) if base_seq > 0 => data.len().saturating_sub(end),
                    _ => 0,
                };
                break History {
                    cols,
                    rows,
                    end_seq: base_seq + data.len() as u64,
                    data: B64.encode(&data[from..]),
                };
            }
            ServerEvent::AttachRefused { message, .. } => return Err(message),
            _ => {}
        }
    };
    // Answered in turn, so the attach is done with by then.
    tail(stream, &session).await?;
    Ok(Some(got))
}

#[cfg(test)]
mod tests {
    use super::*;
    use nebula_core::AgentId;
    use tokio::io::DuplexStream;

    fn session() -> SessionRef {
        SessionRef::Agent(AgentId("A".into()))
    }

    async fn asked(daemon: &mut DuplexStream) -> Option<ClientRequest> {
        read_frame(daemon).await.unwrap()
    }

    async fn answer_tail(daemon: &mut DuplexStream, live: bool) {
        let Some(ClientRequest::TailOutput { req_id, .. }) = asked(daemon).await else {
            panic!("asks for the size first");
        };
        let tail = live.then(|| OutputTail {
            cols: 114,
            rows: 37,
            end_seq: 9,
            data: vec![b'x'],
        });
        let session = session();
        let event = ServerEvent::OutputTail {
            req_id,
            session,
            tail,
        };
        write_frame(daemon, &event).await.unwrap();
    }

    #[tokio::test]
    async fn attaches_at_the_size_it_has_and_gives_all_of_it() {
        let (mut app, mut daemon) = tokio::io::duplex(4096);
        let serve = async {
            answer_tail(&mut daemon, true).await;
            let Some(ClientRequest::Attach {
                from_seq,
                cols,
                rows,
                ..
            }) = asked(&mut daemon).await
            else {
                panic!("attaches");
            };
            assert_eq!((from_seq, cols, rows), (None, 114, 37));
            let all = ServerEvent::Scrollback {
                session: session(),
                base_seq: 5,
                data: b"hello".to_vec(),
            };
            write_frame(&mut daemon, &all).await.unwrap();
            answer_tail(&mut daemon, true).await;
        };
        let (got, ()) = tokio::join!(history(&mut app, session(), None), serve);
        let got = got.unwrap().unwrap();
        assert_eq!((got.cols, got.rows, got.end_seq), (114, 37, 10));
        assert_eq!(got.data, B64.encode("hello"));
    }

    #[tokio::test]
    async fn only_the_end_is_sent_of_output_whose_start_is_gone() {
        for (base_seq, sent) in [(5, "llo"), (0, "hello")] {
            let (mut app, mut daemon) = tokio::io::duplex(4096);
            let serve = async {
                answer_tail(&mut daemon, true).await;
                asked(&mut daemon).await;
                let all = ServerEvent::Scrollback {
                    session: session(),
                    base_seq,
                    data: b"hello".to_vec(),
                };
                write_frame(&mut daemon, &all).await.unwrap();
                answer_tail(&mut daemon, true).await;
            };
            let (got, ()) = tokio::join!(history(&mut app, session(), Some(3)), serve);
            let got = got.unwrap().unwrap();
            assert_eq!((got.end_seq, got.data), (base_seq + 5, B64.encode(sent)));
        }
    }

    #[tokio::test]
    async fn a_sleeping_session_is_left_asleep() {
        let (mut app, mut daemon) = tokio::io::duplex(4096);
        let (got, ()) = tokio::join!(
            history(&mut app, session(), None),
            answer_tail(&mut daemon, false)
        );
        assert!(got.unwrap().is_none());
        drop(app);
        assert!(asked(&mut daemon).await.is_none(), "nothing more was asked");
    }
}
