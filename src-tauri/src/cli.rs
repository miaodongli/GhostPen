//! File and reference commands. The drawing engine cannot open files or choose destinations.
use crate::storage;
use base64::prelude::*;
use serde_json::{json, Value};
use std::{
    env,
    io::{self, Read, Write},
    path::{Path, PathBuf},
    process,
};

struct Job {
    input: Option<PathBuf>,
    output: Option<PathBuf>,
    preview: Option<PathBuf>,
    request: Value,
}

enum Task {
    Reference(&'static str),
    File(Job),
}

fn reference(cmd: &str, words: &[String], full: bool) -> Result<&'static str, String> {
    let key = match (cmd, words, full) {
        ("help" | "schema", [], true) => "help --full".into(),
        (_, _, true) => return Err("INVALID_REQUEST: 使用 --full 时请省略主题。".into()),
        ("help" | "schema", [], _) => cmd.to_owned(),
        ("help" | "schema", _, _) => format!("help {}", words.join(" ")),
        ("example", [name], _) if name == "darzens" => "example darzens".into(),
        ("example", _, _) => {
            return Err("INVALID_REQUEST: 请使用 ghostpen example darzens --json。".into())
        }
        _ => cmd.to_owned(),
    };
    include_str!(concat!(env!("OUT_DIR"), "/cli-pages.txt"))
        .lines()
        .filter_map(|line| line.split_once('\t'))
        .find_map(|(name, reply)| (name == key).then_some(reply))
        .ok_or_else(|| {
            "INVALID_REQUEST: 未知主题。请先查看 ghostpen help 或 ghostpen schema。".into()
        })
}

// Parse before creating a runtime directory, opening files or consuming stdin.
fn parse(args: &[String]) -> Result<Task, String> {
    let mut words = vec![];
    let mut flags = json!({});
    let mut iter = args.iter().cloned();
    while let Some(word) = iter.next() {
        if let Some(key) = word.strip_prefix("--") {
            if flags.get(key).is_some() {
                return Err(format!("选项 --{key} 重复"));
            }
            flags[key] = match key {
                "json" | "dry-run" | "help" | "version" | "full" | "strict" | "visual" => {
                    json!(true)
                }
                "ops" | "out" | "preview" | "id" | "with" | "to" | "from" | "step" | "labels"
                | "element" | "charge" | "bond-order" | "neighbor" | "template" | "smiles"
                | "width-mm" | "height-mm" | "dpi" | "base" | "request-id" | "scale" | "scope"
                | "map" => json!(iter
                    .next()
                    .filter(|s| !s.starts_with("--"))
                    .ok_or_else(|| format!("选项 --{key} 缺少值"))?),
                _ => return Err(format!("未知选项 --{key}")),
            };
        } else {
            words.push(word);
        }
    }
    let mut cmd = if flags["help"] == true {
        "help".into()
    } else if flags["version"] == true {
        "version".into()
    } else if words.is_empty() {
        return Err("请提供命令，或用 --help 查看帮助。".into());
    } else {
        words.remove(0)
    };
    if matches!(cmd.as_str(), "group" | "arrow" | "template") && !words.is_empty() {
        cmd.push(' ');
        cmd.push_str(&words.remove(0));
    }
    let input = match cmd.as_str() {
        "inspect" | "preview" | "check" | "export" | "apply" | "import" | "group replace"
        | "arrow edit" | "clean" => Some(PathBuf::from(words.first().ok_or("请提供图稿路径。")?)),
        "help" | "version" | "new" | "draw" | "example" | "template list" | "schema" => None,
        _ => return Err(format!("未知命令 {cmd}。请查看 ghostpen --help。")),
    };
    if words.len()
        > if matches!(cmd.as_str(), "help" | "schema") {
            2
        } else {
            usize::from(input.is_some() || cmd == "example")
        }
    {
        return Err("参数过多。".into());
    }
    let options: std::collections::BTreeMap<&str, Vec<&str>> =
        serde_json::from_str(include_str!(concat!(env!("OUT_DIR"), "/cli-options.json")))
            .expect("Generated CLI options");
    let allowed = options.get(cmd.as_str()).ok_or("缺少命令定义。")?;
    for flag in flags.as_object().unwrap().keys() {
        if flag != "json" && !allowed.contains(&flag.as_str()) {
            return Err(format!("INVALID_REQUEST: 命令 {cmd} 不支持选项 --{flag}。"));
        }
    }
    if matches!(
        cmd.as_str(),
        "help" | "schema" | "version" | "example" | "template list"
    ) {
        return reference(&cmd, &words, flags["full"] == true).map(Task::Reference);
    }
    let path = |key: &str| flags[key].as_str().map(PathBuf::from);
    let output = path("out");
    let preview = path("preview");
    let request = json!({"cmd":cmd,"args":words,"flags":flags,"version":env!("CARGO_PKG_VERSION")});
    Ok(Task::File(Job {
        input,
        output,
        preview,
        request,
    }))
}

fn read_inputs(job: &mut Job) -> Result<(), String> {
    let req = &mut job.request;
    if let Some(p) = &job.input {
        let data = storage::read(p)?;
        req["revision"] = json!(storage::revision(&data));
        req["data"] = json!(BASE64_STANDARD.encode(&data));
    }
    if let Some(file) = req["flags"]["ops"].as_str() {
        let bytes = if file == "-" {
            let mut data = vec![];
            const MAX: u64 = 64 * 1024 * 1024;
            io::stdin()
                .take(MAX + 1)
                .read_to_end(&mut data)
                .map_err(|e| e.to_string())?;
            if data.len() > MAX as usize {
                return Err("输入超过 64 MiB。".into());
            }
            data
        } else {
            storage::read(Path::new(file))?
        };
        req["batch"] = serde_json::from_slice(&bytes).map_err(|e| {
            format!(
                "JSON 格式无效（第 {} 行，第 {} 列）。",
                e.line(),
                e.column()
            )
        })?;
    }
    Ok(())
}

fn respond(value: Value, status: i32) -> ! {
    println!("{value}");
    let _ = io::stdout().flush();
    process::exit(status)
}
fn fail(message: String) -> ! {
    let code = message
        .split_once(": ")
        .map(|(c, _)| c)
        .filter(|c| c.chars().all(|b| b.is_ascii_uppercase() || b == '_'))
        .unwrap_or("CLI_ERROR");
    let code = if code == "REVISION_CONFLICT" {
        "STALE_REVISION"
    } else {
        code
    };
    respond(
        json!({"ok":false,"error":{"code":code,"message":message}}),
        2,
    )
}

fn persist(job: &Job, result: &mut Value) -> Result<(), String> {
    let req = &job.request;
    let bytes = |s: &str| BASE64_STANDARD.decode(s).map_err(|e| e.to_string());
    if let Some(encoded) = result.get("previewData").and_then(Value::as_str) {
        let data = bytes(encoded)?;
        let path = match &job.preview {
            Some(p) => {
                storage::save(p, &data, None, false)?;
                p.clone()
            }
            None => {
                let mut f = tempfile::Builder::new()
                    .prefix("ghostpen-")
                    .suffix(".png")
                    .tempfile()
                    .map_err(|e| e.to_string())?;
                f.write_all(&data).map_err(|e| e.to_string())?;
                f.into_temp_path().keep().map_err(|e| e.to_string())?
            }
        };
        result["report"]["preview"] = json!(path);
    }
    if result["report"]["ok"] == false || req["flags"]["dry-run"] == true {
        return Ok(());
    }
    if let Some(encoded) = result.get("file").and_then(Value::as_str) {
        let data = bytes(encoded)?;
        let in_place = job.output.is_none()
            && matches!(
                req["cmd"].as_str(),
                Some("apply" | "clean" | "group replace" | "arrow edit")
            );
        let path = if in_place {
            job.input.as_ref()
        } else {
            job.output.as_ref()
        }
        .ok_or("请用 --out 指定输出路径。")?;
        let expected = if in_place {
            if !path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("ghostpen"))
            {
                return Err("只能原位修改 .ghostpen 文件。".into());
            }
            Some(req["revision"].as_str().ok_or("缺少原始版本标识。")?)
        } else {
            None
        };
        storage::save(path, &data, expected, in_place)?;
        if in_place {
            result["report"]["backup"] = json!(storage::backup_path(path));
        }
        result["report"]["output"] = json!(path);
        result["report"]["outputRevision"] = json!(storage::revision(&data));
        if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ghostpen"))
        {
            result["report"]["revision"] = result["report"]["outputRevision"].clone();
        }
    }
    Ok(())
}
pub fn run() {
    let mut args = env::args().skip(1).collect::<Vec<_>>();
    if args.is_empty() {
        args.push("--help".to_string());
    }
    let mut job = match parse(&args).unwrap_or_else(|e| fail(e)) {
        Task::Reference(reply) => {
            println!("{reply}");
            return;
        }
        Task::File(job) => job,
    };
    let (job, mut result) = crate::worker::supervise(move || {
        read_inputs(&mut job)?;
        let result = crate::worker::execute(&job.request)?;
        Ok((job, result))
    })
    .unwrap_or_else(|e| fail(e));
    persist(&job, &mut result).unwrap_or_else(|e| fail(e));
    let report = result["report"].take();
    let code = if report["ok"] == false { 1 } else { 0 };
    respond(report, code)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn task(args: &[&str]) -> Result<Task, String> {
        parse(&args.iter().map(|s| s.to_string()).collect::<Vec<_>>())
    }

    fn reply(args: &[&str]) -> Value {
        let Task::Reference(data) = task(args).unwrap() else {
            panic!("Unexpected file worker for {args:?}");
        };
        serde_json::from_str(data).unwrap()
    }

    #[test]
    fn compiled_reference_tracks_the_binary_and_supports_both_help_spellings() {
        let catalog = reply(&["--help"]);
        assert_eq!(catalog["version"], env!("CARGO_PKG_VERSION"));
        assert_eq!(catalog["version"], reply(&["--version"])["version"]);
        assert_eq!(catalog["commands"].as_object().unwrap().len(), 7);
        assert_eq!(reply(&["help", "apply"]), reply(&["apply", "--help"]));
        assert_eq!(
            reply(&["schema", "arrow.reverse"])["required"],
            json!(["arrow"])
        );
        assert_eq!(
            reply(&["group", "replace", "--help"])["command"],
            "group replace"
        );
        assert!(reply(&["help", "--full"])["capabilities"]["operations"].is_object());
    }

    #[test]
    fn reject_mixed_modes_before_reading_files_or_standard_input() {
        for args in [
            &["schema", "bad.topic"][..],
            &["help", "--ops", "-"],
            &["apply", "absent.ghostpen", "--full"],
            &["help", "--full", "apply"],
            &["version", "--out", "ignored"],
            &["example", "unknown"],
            &["--help", "--help"],
        ] {
            assert!(task(args).is_err(), "{args:?}");
        }
        assert!(matches!(
            task(&["apply", "absent.ghostpen", "--ops", "-"]),
            Ok(Task::File(_))
        ));
    }
}
