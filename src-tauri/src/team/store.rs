//! The mail: messages, and who started whom, in one SQLite file. The command,
//! the watcher and the app each open it for what they need; SQLite keeps
//! their writes apart.

use rusqlite::{params, Connection, OptionalExtension, Row};
use serde::Serialize;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::Duration;

/// What a message is. `Notice` is Observatory's own, about a thread that
/// stopped or never answered.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Task,
    Message,
    Question,
    Reply,
    Done,
    Notice,
}

impl Kind {
    fn word(self) -> &'static str {
        match self {
            Kind::Task => "task",
            Kind::Message => "message",
            Kind::Question => "question",
            Kind::Reply => "reply",
            Kind::Done => "done",
            Kind::Notice => "notice",
        }
    }

    fn of(word: &str) -> Kind {
        match word {
            "task" => Kind::Task,
            "question" => Kind::Question,
            "reply" => Kind::Reply,
            "done" => Kind::Done,
            "notice" => Kind::Notice,
            _ => Kind::Message,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    pub id: i64,
    /// Agent ids. A notice is `from` the thread it's about.
    pub from: String,
    pub to: String,
    pub kind: Kind,
    pub body: String,
    pub reply_to: Option<i64>,
    /// Milliseconds since 1970, as every time here.
    pub at: i64,
    pub read_at: Option<i64>,
    /// When its thread was last told it has mail, and how many times.
    pub pointed_at: Option<i64>,
    pub points: i64,
    /// Its sender was told nobody dealt with it.
    pub noticed: bool,
}

/// A thread another one started.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Link {
    pub worker: String,
    pub starter: String,
    pub depth: i64,
    pub at: i64,
    pub done_at: Option<i64>,
    /// When its starter was told it stopped without saying it's done; none
    /// again once it's back at work.
    pub stopped_at: Option<i64>,
}

pub struct Store {
    /// Shared by the watcher's tasks; nothing holds it across an await.
    db: Mutex<Connection>,
}

type Res<T> = Result<T, String>;

fn say(e: rusqlite::Error) -> String {
    format!("The mail couldn't be read or written: {e}")
}

const COLS: &str =
    "id, from_id, to_id, kind, body, reply_to, at, read_at, pointed_at, points, noticed";

fn message(r: &Row) -> rusqlite::Result<Message> {
    Ok(Message {
        id: r.get(0)?,
        from: r.get(1)?,
        to: r.get(2)?,
        kind: Kind::of(&r.get::<_, String>(3)?),
        body: r.get(4)?,
        reply_to: r.get(5)?,
        at: r.get(6)?,
        read_at: r.get(7)?,
        pointed_at: r.get(8)?,
        points: r.get(9)?,
        noticed: r.get(10)?,
    })
}

fn link(r: &Row) -> rusqlite::Result<Link> {
    Ok(Link {
        worker: r.get(0)?,
        starter: r.get(1)?,
        depth: r.get(2)?,
        at: r.get(3)?,
        done_at: r.get(4)?,
        stopped_at: r.get(5)?,
    })
}

impl Store {
    /// The mail in `dir`, made the first time.
    pub fn open(dir: &Path) -> Res<Store> {
        std::fs::create_dir_all(dir).map_err(|e| format!("No mail folder: {e}"))?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = std::fs::set_permissions(dir, std::fs::Permissions::from_mode(0o700));
        }
        let db = Connection::open(dir.join("mail.db")).map_err(say)?;
        db.busy_timeout(Duration::from_secs(5)).map_err(say)?;
        db.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS messages (
               id INTEGER PRIMARY KEY AUTOINCREMENT,
               from_id TEXT NOT NULL,
               to_id TEXT NOT NULL,
               kind TEXT NOT NULL,
               body TEXT NOT NULL,
               reply_to INTEGER,
               at INTEGER NOT NULL,
               read_at INTEGER,
               pointed_at INTEGER,
               points INTEGER NOT NULL DEFAULT 0,
               noticed INTEGER NOT NULL DEFAULT 0
             );
             CREATE INDEX IF NOT EXISTS messages_to ON messages (to_id, read_at);
             CREATE INDEX IF NOT EXISTS messages_reply ON messages (reply_to);
             CREATE TABLE IF NOT EXISTS links (
               worker TEXT PRIMARY KEY,
               starter TEXT NOT NULL,
               depth INTEGER NOT NULL,
               at INTEGER NOT NULL,
               done_at INTEGER,
               stopped_at INTEGER
             );",
        )
        .map_err(say)?;
        Ok(Store { db: Mutex::new(db) })
    }

    fn db(&self) -> MutexGuard<'_, Connection> {
        self.db.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn messages(&self, rest: &str, with: impl rusqlite::Params) -> Res<Vec<Message>> {
        let db = self.db();
        let mut q = db
            .prepare(&format!("SELECT {COLS} FROM messages {rest}"))
            .map_err(say)?;
        let rows = q.query_map(with, message).map_err(say)?;
        let out: rusqlite::Result<Vec<Message>> = rows.collect();
        out.map_err(say)
    }

    pub fn add(
        &self,
        from: &str,
        to: &str,
        kind: Kind,
        body: &str,
        reply_to: Option<i64>,
        at: i64,
    ) -> Res<i64> {
        let db = self.db();
        db
            .execute(
                "INSERT INTO messages (from_id, to_id, kind, body, reply_to, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![from, to, kind.word(), body, reply_to, at],
            )
            .map_err(say)?;
        Ok(db.last_insert_rowid())
    }

    pub fn get(&self, id: i64) -> Res<Option<Message>> {
        Ok(self.messages("WHERE id = ?1", [id])?.pop())
    }

    /// The task `worker` was last started on.
    pub fn task_for(&self, worker: &str) -> Res<Option<Message>> {
        Ok(self
            .messages(
                "WHERE to_id = ?1 AND kind = 'task' ORDER BY id DESC LIMIT 1",
                [worker],
            )?
            .pop())
    }

    /// Take `to`'s unread mail, oldest first: two checks at once never both
    /// get a message.
    pub fn take(&self, to: &str, at: i64) -> Res<Vec<Message>> {
        let db = self.db();
        let mut q = db
            .prepare(&format!(
                "UPDATE messages SET read_at = ?2 WHERE to_id = ?1 AND read_at IS NULL RETURNING {COLS}"
            ))
            .map_err(say)?;
        let rows = q.query_map(params![to, at], message).map_err(say)?;
        let mut out: Vec<Message> = rows.collect::<Result<_, _>>().map_err(say)?;
        out.sort_by_key(|m| m.id);
        Ok(out)
    }

    /// Every message nobody has read.
    pub fn unread(&self) -> Res<Vec<Message>> {
        self.messages("WHERE read_at IS NULL ORDER BY id", [])
    }

    /// Questions asked since `since` with no reply yet.
    pub fn unanswered(&self, since: i64) -> Res<Vec<Message>> {
        self.messages(
            "WHERE kind = 'question' AND at >= ?1
             AND NOT EXISTS (SELECT 1 FROM messages r WHERE r.reply_to = messages.id AND r.from_id = messages.to_id)
             ORDER BY id",
            [since],
        )
    }

    /// The reply to question `id` from the thread it was put to.
    pub fn reply_to(&self, id: i64) -> Res<Option<Message>> {
        let found = self.messages(
            "WHERE reply_to = ?1 AND from_id = (SELECT to_id FROM messages WHERE id = ?1) ORDER BY id LIMIT 1",
            [id],
        )?;
        Ok(found.into_iter().next())
    }

    pub fn mark_read(&self, id: i64, at: i64) -> Res<()> {
        self.db()
            .execute(
                "UPDATE messages SET read_at = ?2 WHERE id = ?1 AND read_at IS NULL",
                params![id, at],
            )
            .map(drop)
            .map_err(say)
    }

    pub fn mark_pointed(&self, to: &str, at: i64) -> Res<()> {
        self.db()
            .execute(
                "UPDATE messages SET pointed_at = ?2, points = points + 1 WHERE to_id = ?1 AND read_at IS NULL",
                params![to, at],
            )
            .map(drop)
            .map_err(say)
    }

    pub fn mark_noticed(&self, id: i64) -> Res<()> {
        self.db()
            .execute("UPDATE messages SET noticed = 1 WHERE id = ?1", [id])
            .map(drop)
            .map_err(say)
    }

    /// How many messages the two sent each other since `since`.
    pub fn between(&self, a: &str, b: &str, since: i64) -> Res<i64> {
        self.db()
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE at >= ?3 AND kind != 'notice'
                 AND ((from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1))",
                params![a, b, since],
                |r| r.get(0),
            )
            .map_err(say)
    }

    /// The last `limit` messages with both ends among `ids`, oldest first.
    pub fn among(&self, ids: &[String], limit: i64) -> Res<Vec<Message>> {
        let ids = serde_json::to_string(ids).map_err(|e| e.to_string())?;
        let mut out = self.messages(
            "WHERE from_id IN (SELECT value FROM json_each(?1)) AND to_id IN (SELECT value FROM json_each(?1))
             ORDER BY id DESC LIMIT ?2",
            params![ids, limit],
        )?;
        out.reverse();
        Ok(out)
    }

    /// Everyone `id` has written to or heard from.
    pub fn correspondents(&self, id: &str) -> Res<Vec<String>> {
        let db = self.db();
        let mut q = db
            .prepare(
                "SELECT to_id FROM messages WHERE from_id = ?1 UNION SELECT from_id FROM messages WHERE to_id = ?1",
            )
            .map_err(say)?;
        let rows = q.query_map([id], |r| r.get(0)).map_err(say)?;
        let out: rusqlite::Result<Vec<String>> = rows.collect();
        out.map_err(say)
    }

    pub fn add_link(&self, worker: &str, starter: &str, depth: i64, at: i64) -> Res<()> {
        self.db()
            .execute(
                "INSERT OR REPLACE INTO links (worker, starter, depth, at) VALUES (?1, ?2, ?3, ?4)",
                params![worker, starter, depth, at],
            )
            .map(drop)
            .map_err(say)
    }

    pub fn links(&self) -> Res<Vec<Link>> {
        let db = self.db();
        let mut q = db
            .prepare("SELECT worker, starter, depth, at, done_at, stopped_at FROM links ORDER BY at, worker")
            .map_err(say)?;
        let rows = q.query_map([], link).map_err(say)?;
        let out: rusqlite::Result<Vec<Link>> = rows.collect();
        out.map_err(say)
    }

    /// Who started `worker`, when a thread did.
    pub fn link(&self, worker: &str) -> Res<Option<Link>> {
        self.db()
            .query_row(
                "SELECT worker, starter, depth, at, done_at, stopped_at FROM links WHERE worker = ?1",
                [worker],
                link,
            )
            .optional()
            .map_err(say)
    }

    /// `worker` said it's done (`Some`), or has more to do (`None`).
    pub fn set_done(&self, worker: &str, at: Option<i64>) -> Res<()> {
        self.db()
            .execute(
                "UPDATE links SET done_at = ?2, stopped_at = NULL WHERE worker = ?1",
                params![worker, at],
            )
            .map(drop)
            .map_err(say)
    }

    /// Forget what's older than `before`: mail nobody will read again, and
    /// who started threads long since over.
    pub fn prune(&self, before: i64) -> Res<()> {
        let db = self.db();
        db.execute("DELETE FROM messages WHERE at < ?1", [before])
            .map_err(say)?;
        db.execute("DELETE FROM links WHERE at < ?1", [before])
            .map(drop)
            .map_err(say)
    }

    pub fn set_stopped(&self, worker: &str, at: Option<i64>) -> Res<()> {
        self.db()
            .execute(
                "UPDATE links SET stopped_at = ?2 WHERE worker = ?1",
                params![worker, at],
            )
            .map(drop)
            .map_err(say)
    }
}
