//! Single-use, in-process JS runtime. No webview or file/network bindings.
use base64::prelude::*;
use rquickjs::{
    function::Func, CatchResultExt, Context, Ctx, Exception, Function, Module, Object, Promise,
    Runtime, TypedArray,
};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    time::{Duration, Instant},
};

static CANCELLED: AtomicBool = AtomicBool::new(false);
const JOB: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/file-worker.qbc"));

fn check(start: Instant) -> Result<(), String> {
    if CANCELLED.load(Ordering::Relaxed) {
        Err("CANCELLED: 文件任务已取消。".into())
    } else if start.elapsed() >= Duration::from_secs(90) {
        Err("TIMEOUT: 文件任务超时。".into())
    } else {
        Ok(())
    }
}

// SAFETY: the interpreter is single-threaded. Copy out before any JS re-entry.
fn copy(data: TypedArray<u8>) -> Vec<u8> {
    unsafe { data.as_bytes().unwrap_or_default().to_vec() }
}
fn random(ctx: Ctx, size: usize) -> rquickjs::Result<TypedArray<u8>> {
    if size > 65536 {
        return Err(Exception::throw_range(&ctx, "随机数据请求过大。"));
    }
    let mut data = vec![0; size];
    getrandom::fill(&mut data).map_err(|_| Exception::throw_message(&ctx, "无法生成随机标识。"))?;
    TypedArray::new(ctx, data)
}
fn utf8(ctx: Ctx, text: String) -> rquickjs::Result<TypedArray<u8>> {
    TypedArray::new(ctx, text.into_bytes())
}
fn digest<'js>(ctx: Ctx<'js>, data: TypedArray<'js, u8>) -> rquickjs::Result<TypedArray<'js, u8>> {
    TypedArray::new(ctx, Sha256::digest(copy(data)).to_vec())
}
fn bytes(ctx: Ctx, data: String) -> rquickjs::Result<TypedArray<u8>> {
    let buf = BASE64_STANDARD
        .decode(data)
        .map_err(|_| Exception::throw_type(&ctx, "Base64 编码无效。"))?;
    TypedArray::new(ctx, buf)
}
fn text(ctx: Ctx, data: TypedArray<u8>, label: String, fatal: bool) -> rquickjs::Result<String> {
    let encoding = encoding_rs::Encoding::for_label(label.as_bytes())
        .ok_or_else(|| Exception::throw_type(&ctx, "不支持此编码。"))?;
    let bytes = copy(data);
    let (value, errors) = encoding.decode_with_bom_removal(&bytes);
    if fatal && errors {
        return Err(Exception::throw_type(&ctx, "文字编码无效。"));
    }
    Ok(value.into_owned())
}

// SAFETY: both bytecode blobs are produced by build.rs using the linked
// QuickJS version, then embedded in the executable. No user data is loaded
// as code. Keep the large chemistry module out of ordinary drawing jobs.
fn module<'js>(
    ctx: &Ctx<'js>,
    bytes: &[u8],
) -> rquickjs::Result<Module<'js, rquickjs::module::Evaluated>> {
    let code = miniz_oxide::inflate::decompress_to_vec_zlib(bytes)
        .map_err(|_| Exception::throw_message(ctx, "无法读取内置绘图模块。"))?;
    let (loaded, ready) = unsafe { Module::load(ctx.clone(), &code)? }.eval()?;
    ready.finish::<()>()?;
    Ok(loaded)
}

fn indigo(ctx: Ctx) -> rquickjs::Result<Function> {
    const CODE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/indigo.qbc"));
    module(&ctx, CODE)?.get("instantiate")
}

fn run(ctx: &Ctx, request: String, start: Instant) -> rquickjs::Result<String> {
    let native = Object::new(ctx.clone())?;
    native.set("indigo", Func::from(indigo))?;
    native.set("random", Func::from(random))?;
    native.set("uuid", Func::from(|| uuid::Uuid::new_v4().to_string()))?;
    native.set("utf8", Func::from(utf8))?;
    native.set("text", Func::from(text))?;
    native.set("digest", Func::from(digest))?;
    native.set("bytes", Func::from(bytes))?;
    native.set(
        "base64",
        Func::from(|b: TypedArray<u8>| BASE64_STANDARD.encode(copy(b))),
    )?;
    native.set(
        "now",
        Func::from(move || start.elapsed().as_secs_f64() * 1e3),
    )?;
    crate::render::install(&native)?;
    ctx.globals().set("native", native)?;
    module(ctx, JOB)?;
    let run: Function = ctx.globals().get("fileJob")?;
    let result: Promise = run.call((request,))?;
    result.finish()
}

// Supervise blocked stdin as well as computation. Only the main thread can
// persist a reply, after cancellation and timeout have both been checked.
pub fn supervise<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    let start = Instant::now();
    ctrlc::set_handler(|| CANCELLED.store(true, Ordering::Relaxed)).map_err(|e| e.to_string())?;
    let (send, receive) = mpsc::sync_channel(1);
    std::thread::Builder::new()
        .stack_size(16 << 20)
        .spawn(move || {
            let _ = send.send(work());
        })
        .map_err(|e| e.to_string())?;
    loop {
        let result = receive.recv_timeout(Duration::from_millis(20));
        check(start)?;
        match result {
            Ok(reply) => return reply,
            Err(mpsc::RecvTimeoutError::Timeout) => continue,
            Err(mpsc::RecvTimeoutError::Disconnected) => return Err("离线绘图任务已停止。".into()),
        }
    }
}

pub fn execute(request: &Value) -> Result<Value, String> {
    let start = Instant::now();
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_max_stack_size(12 << 20);
    rt.set_memory_limit(1024 << 20);
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;
    let reply = ctx.with(|ctx| {
        run(&ctx, request.to_string(), start)
            .catch(&ctx)
            .map_err(|e| format!("WORKER: {e}"))
    })?;
    serde_json::from_str(&reply).map_err(|e| e.to_string())
}
