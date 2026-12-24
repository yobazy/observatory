//! run.rs with a sandbox left running.

use super::*;

#[tokio::test]
async fn its_own_sandbox_is_stopped_last_and_another_keeps_it() {
    let p = Place::new("sandbox");
    let mut m = Fake::new();
    m.left[0] = Err("a process uses its .sandbox/".into());
    assert_eq!(p.look(&m).await.unwrap(), "a process uses its .sandbox/");
    let did = m.did();
    assert!(!did
        .iter()
        .any(|d| d.starts_with("archive") || d.starts_with("stop")));
    // Someone connected between the look and the removal.
    m.left = [Ok(()), Err("something is connected to it".into())];
    assert_eq!(p.look(&m).await.unwrap(), "something is connected to it");
    assert!(!m.did().iter().any(|d| d.starts_with("remove")));
    assert_eq!(m.archived(), 0);
    // Not tried again at every look.
    p.look(&m).await;
    assert!(!m.did().iter().any(|d| d.starts_with("archive")));
}
