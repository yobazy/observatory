//! The machine's own file: one that's garbled, and what apps note in it.

use super::*;

#[tokio::test]
async fn a_file_that_cant_be_made_out_cleans_nothing() {
    let (p, m) = (Place::new("garbled"), Fake::new());
    std::fs::write(p.file(), "{ half").unwrap();
    let mut lease = p.lease(Role::App);
    assert!(tick(&p.file(), &mut lease, &m, NOW).await.is_err());
    assert!(m.did().is_empty());
}

#[test]
fn an_apps_next_note_takes_its_last_ones_place() {
    let p = Place::new("notes");
    p.note(vec![hold("a1", "draft")]);
    p.note(vec![hold("a2", "pinned")]);
    let notes = store::read(&p.file()).unwrap().notes;
    assert_eq!(notes.len(), 1);
    assert_eq!(notes[0].holds, vec![hold("a2", "pinned")]);
}
