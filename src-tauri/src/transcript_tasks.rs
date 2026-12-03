//! What the reader keeps of the Task tools' results, to replay the plan.

/// A task as a TaskList or TaskGet saw it, with only what the reader draws.
fn task_seen(task: &serde_json::Value) -> Option<serde_json::Value> {
    let text = |k: &str| task.get(k).and_then(|v| v.as_str());
    Some(serde_json::json!({
        "id": text("id")?,
        "subject": text("subject")?,
        "status": text("status").unwrap_or("pending"),
    }))
}

/// What a Task tool's result says that the reader needs to replay the list:
/// the id a TaskCreate's task got, the list a TaskList saw, the task a
/// TaskGet saw. `logged` is what the CLI logged about the result, when the
/// line carries only this one; `text` is the result itself.
pub(crate) fn task_output(
    tool: &str,
    logged: Option<&serde_json::Value>,
    text: &str,
) -> Option<serde_json::Value> {
    match tool {
        "TaskCreate" => {
            let id = logged
                .and_then(|r| r.pointer("/task/id"))
                .and_then(|v| v.as_str())
                .map(str::to_string)
                // "Task #3 created successfully: Run the tests"
                .or_else(|| {
                    let rest = text.trim_start().strip_prefix("Task #")?;
                    let id = rest.split_whitespace().next()?;
                    rest[id.len()..]
                        .trim_start()
                        .starts_with("created")
                        .then(|| id.to_string())
                })?;
            Some(serde_json::json!({ "id": id }))
        }
        "TaskList" => {
            let tasks = logged?.get("tasks")?.as_array()?;
            let tasks: Vec<_> = tasks.iter().filter_map(task_seen).collect();
            Some(serde_json::json!({ "tasks": tasks }))
        }
        "TaskGet" => Some(serde_json::json!({ "task": task_seen(logged?.get("task")?)? })),
        _ => None,
    }
}
