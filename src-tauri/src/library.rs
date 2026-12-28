use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::Manager;

const SEEDS: &str = include_str!("../../templates/mechanisms.json");
const SCHEMA_VERSION: i64 = 1;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TemplateSummary {
    id: String,
    name: String,
    name_en: String,
    keywords: String,
    description: String,
    source_note: String,
    revision: i64,
}

#[derive(Deserialize)]
struct Seed {
    #[serde(flatten)]
    summary: TemplateSummary,
    document: serde_json::Value,
}

fn initialize(db: &mut Connection) -> Result<(), String> {
    let sql_error = |error: rusqlite::Error| error.to_string();
    let transaction = db
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(sql_error)?;
    let version: i64 = transaction
        .query_row("PRAGMA user_version", [], |row| row.get(0))
        .map_err(sql_error)?;
    if version > SCHEMA_VERSION {
        return Err("此机理库由更新的 GhostPen 版本创建。".into());
    }
    if version == 0 {
        transaction
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS mechanism_templates (
                id TEXT PRIMARY KEY, name TEXT NOT NULL, name_en TEXT NOT NULL,
                keywords TEXT NOT NULL, description TEXT NOT NULL, source_note TEXT NOT NULL,
                revision INTEGER NOT NULL CHECK(revision > 0),
                document_json TEXT NOT NULL
             );
             PRAGMA user_version = 1;",
            )
            .map_err(sql_error)?;
    }
    let seeds: Vec<Seed> = serde_json::from_str(SEEDS).map_err(|error| error.to_string())?;
    for seed in seeds {
        let s = seed.summary;
        transaction.execute(
            "INSERT INTO mechanism_templates (id,name,name_en,keywords,description,source_note,revision,document_json)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
             ON CONFLICT(id) DO UPDATE SET name=excluded.name,name_en=excluded.name_en,
                 keywords=excluded.keywords,description=excluded.description,source_note=excluded.source_note,
                 revision=excluded.revision,document_json=excluded.document_json
             WHERE excluded.revision > mechanism_templates.revision",
            params![s.id, s.name, s.name_en, s.keywords, s.description, s.source_note, s.revision, seed.document.to_string()],
        ).map_err(sql_error)?;
    }
    transaction.commit().map_err(sql_error)
}

fn database(dir: &Path) -> Result<Connection, String> {
    std::fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    let mut conn =
        Connection::open(dir.join("mechanisms.sqlite3")).map_err(|error| error.to_string())?;
    conn.busy_timeout(std::time::Duration::from_secs(3))
        .map_err(|error| error.to_string())?;
    initialize(&mut conn)?;
    Ok(conn)
}

fn search(db: &Connection, query: &str) -> rusqlite::Result<Vec<TemplateSummary>> {
    let mut stmt = db.prepare(
        "SELECT id,name,name_en,keywords,description,source_note,revision FROM mechanism_templates
         WHERE instr(lower(name || ' ' || name_en || ' ' || keywords), lower(?1)) > 0
         ORDER BY name_en",
    )?;
    let rows = stmt.query_map([query.trim()], |row| {
        Ok(TemplateSummary {
            id: row.get(0)?,
            name: row.get(1)?,
            name_en: row.get(2)?,
            keywords: row.get(3)?,
            description: row.get(4)?,
            source_note: row.get(5)?,
            revision: row.get(6)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn search_templates(
    app: tauri::AppHandle,
    query: String,
) -> Result<Vec<TemplateSummary>, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        search(&database(&dir)?, &query).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn get_template(app: tauri::AppHandle, id: String) -> Result<String, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        database(&dir)?
            .query_row(
                "SELECT document_json FROM mechanism_templates WHERE id=?1",
                [id],
                |r| r.get(0),
            )
            .map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn seeds_can_be_searched_and_initialization_preserves_newer_rows() {
        let mut db = Connection::open_in_memory().unwrap();
        initialize(&mut db).unwrap();
        assert_eq!(search(&db, "").unwrap().len(), 4);
        assert_eq!(search(&db, "环氧酯").unwrap()[0].id, "darzens");
        assert_eq!(search(&db, "e1cb").unwrap()[0].id, "aldol");
        assert!(search(&db, "%").unwrap().is_empty());
        db.execute(
            "UPDATE mechanism_templates SET revision=1, document_json='{}' WHERE id='darzens'",
            [],
        )
        .unwrap();
        initialize(&mut db).unwrap();
        let (revision, document): (i64, String) = db
            .query_row(
                "SELECT revision, document_json FROM mechanism_templates WHERE id='darzens'",
                [],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .unwrap();
        assert_eq!(revision, 3);
        assert!(document.contains("R3"));
        db.execute(
            "UPDATE mechanism_templates SET revision=4 WHERE id='darzens'",
            [],
        )
        .unwrap();
        initialize(&mut db).unwrap();
        assert_eq!(search(&db, "Darzens").unwrap()[0].revision, 4);
    }

    #[test]
    fn unsupported_database_version_is_left_intact() {
        let mut db = Connection::open_in_memory().unwrap();
        db.execute_batch("PRAGMA user_version=2;").unwrap();
        assert!(initialize(&mut db).is_err());
        let version: i64 = db
            .query_row("PRAGMA user_version", [], |row| row.get(0))
            .unwrap();
        assert_eq!(version, 2);
    }
}
