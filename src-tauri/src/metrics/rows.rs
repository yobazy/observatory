//! The summary's rows (summary.rs), as the Metrics view reads them (camelCase).

use serde::{Deserialize, Serialize};

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct AppRow {
    pub app: String,
    pub machine: Option<String>,
    pub events: usize,
    pub sessions: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct DayRow {
    pub day: String,
    pub desktop: usize,
    pub web: usize,
    pub phone: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Workflow {
    pub app: String,
    pub name: String,
    pub count: usize,
    pub failed: usize,
}

#[derive(Debug, Serialize, Deserialize, Clone, PartialEq)]
pub struct Step {
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Funnel {
    pub name: String,
    pub steps: Vec<Step>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Via {
    pub via: String,
    pub count: usize,
    pub median_ms: Option<i64>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Answer {
    pub count: usize,
    pub median_ms: Option<i64>,
    pub p90_ms: Option<i64>,
    pub by_via: Vec<Via>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Timing {
    pub app: String,
    pub name: String,
    pub count: usize,
    pub median_ms: Option<i64>,
    pub p90_ms: Option<i64>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Slow {
    pub app: String,
    pub name: String,
    pub median_ms: i64,
    pub count: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Screen {
    pub app: String,
    pub name: String,
    pub opens: usize,
    pub median_ms: Option<i64>,
    pub total_ms: i64,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Abandoned {
    pub path: String,
    pub opened: usize,
    pub finished: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Fallback {
    pub app: String,
    pub from: String,
    pub count: usize,
    pub waiting: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct ErrorRow {
    pub app: String,
    pub name: String,
    pub kind: Option<String>,
    pub count: usize,
    /// When it last happened, and the app's version then.
    pub last: i64,
    pub version: Option<String>,
    /// The screens it happens on most, for the events that say.
    pub screens: Vec<Step>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct FailedStep {
    pub app: String,
    pub name: String,
    pub step: String,
    pub count: usize,
    pub last: i64,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Retry {
    pub app: String,
    pub name: String,
    pub count: usize,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MachineConn {
    pub machine: String,
    pub count: usize,
    pub offline_ms: i64,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Reconnects {
    pub count: usize,
    pub offline_ms: i64,
    pub median_ms: Option<i64>,
    pub by_machine: Vec<MachineConn>,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub days: i64,
    pub since: i64,
    pub until: i64,
    pub source: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub hub_error: Option<String>,
    pub events: usize,
    pub sessions: usize,
    pub apps: Vec<AppRow>,
    pub daily: Vec<DayRow>,
    pub workflows: Vec<Workflow>,
    pub funnels: Vec<Funnel>,
    pub answer: Answer,
    pub timings: Vec<Timing>,
    pub slowest: Vec<Slow>,
    pub screens: Vec<Screen>,
    pub abandoned: Vec<Abandoned>,
    pub fallbacks: Vec<Fallback>,
    pub errors: Vec<ErrorRow>,
    pub failed_steps: Vec<FailedStep>,
    pub retries: Vec<Retry>,
    pub reconnects: Reconnects,
    /// What became of the tasks (tasks.rs); None when only one app is asked about.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tasks: Option<super::tasks::Tasks>,
    /// How Home's questions went (home.rs); None when it wasn't used.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub home: Option<super::home::Home>,
}
