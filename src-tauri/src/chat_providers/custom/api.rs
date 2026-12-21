use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read};
use std::time::Duration;

const ERROR_BODY_BYTES: u64 = 64 * 1024;
const LIST_BODY_BYTES: u64 = 4 * 1024 * 1024;

#[derive(Clone, Debug)]
pub struct Endpoint {
    pub base_url: String,
    pub api_key: Option<String>,
}

#[derive(Clone, Debug, Default, PartialEq)]
pub struct Call {
    pub id: String,
    pub name: String,
    pub arguments: String,
}

#[derive(Clone, Debug, Default)]
pub struct Reply {
    pub text: String,
    pub reasoning: String,
    pub calls: Vec<Call>,
    pub finish: Option<String>,
    pub usage: Option<(i64, i64)>,
}

#[derive(Debug)]
pub enum ApiError {
    Cancelled,
    Status(u16, String),
    Other(String),
}

impl ApiError {
    pub fn text(&self) -> String {
        match self {
            Self::Cancelled => "Stopped.".into(),
            Self::Status(code, message) if message.is_empty() => format!("The API answered {code}."),
            Self::Status(code, message) => format!("The API answered {code}: {message}"),
            Self::Other(message) => message.clone(),
        }
    }
}

pub enum Piece<'a> {
    Text(&'a str),
    Reasoning(&'a str),
}

pub fn url(base: &str, path: &str) -> String {
    format!("{}/{}", base.trim().trim_end_matches('/'), path.trim_start_matches('/'))
}

fn agent(read_timeout: Option<Duration>) -> ureq::Agent {
    ureq::Agent::config_builder()
        .http_status_as_error(false)
        .max_redirects(3)
        .user_agent("SpaleStudio")
        .timeout_connect(Some(Duration::from_secs(20)))
        .timeout_recv_response(read_timeout)
        .timeout_recv_body(read_timeout)
        .build()
        .into()
}

fn with_key<B>(request: ureq::RequestBuilder<B>, endpoint: &Endpoint) -> ureq::RequestBuilder<B> {
    match endpoint.api_key.as_deref().filter(|k| !k.is_empty()) {
        Some(key) => request.header("Authorization", format!("Bearer {key}")),
        None => request,
    }
}

fn error_message(text: &str) -> String {
    let parsed: Option<Value> = serde_json::from_str(text).ok();
    let found = parsed.as_ref().and_then(|v| {
        v["error"]["message"].as_str()
            .or_else(|| v["error"].as_str())
            .or_else(|| v["message"].as_str())
            .or_else(|| v["detail"].as_str())
            .map(String::from)
            .or_else(|| v["detail"].as_array().map(|a| a.iter().filter_map(|d| d["msg"].as_str()).collect::<Vec<_>>().join("; ")))
    });
    let message = found.unwrap_or_else(|| text.trim().to_string());
    message.chars().take(1200).collect()
}

fn read_error(response: &mut ureq::http::Response<ureq::Body>) -> String {
    let mut text = String::new();
    let _ = response.body_mut().as_reader().take(ERROR_BODY_BYTES).read_to_string(&mut text);
    error_message(&text)
}

fn unreachable(endpoint: &Endpoint, error: ureq::Error) -> ApiError {
    ApiError::Other(format!("{} could not be reached: {error}", endpoint.base_url.trim()))
}

pub fn list_models(endpoint: &Endpoint) -> Result<Vec<String>, String> {
    let request = with_key(agent(Some(Duration::from_secs(30))).get(url(&endpoint.base_url, "models")), endpoint);
    let mut response = request.call().map_err(|e| unreachable(endpoint, e).text())?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(ApiError::Status(status, read_error(&mut response)).text());
    }
    let mut text = String::new();
    response.body_mut().as_reader().take(LIST_BODY_BYTES).read_to_string(&mut text).map_err(|e| e.to_string())?;
    let value: Value = serde_json::from_str(&text).map_err(|_| "The model list was not JSON.".to_string())?;
    let rows = value["data"].as_array().or_else(|| value["models"].as_array()).cloned().unwrap_or_default();
    let mut ids: Vec<String> = rows.iter()
        .filter_map(|m| m["id"].as_str().or_else(|| m["name"].as_str()).or_else(|| m.as_str()))
        .map(String::from)
        .collect();
    ids.sort();
    ids.dedup();
    Ok(ids)
}

#[derive(Default)]
struct ThinkSplit {
    raw: String,
    sent_text: usize,
    sent_reasoning: usize,
}

impl ThinkSplit {
    fn parts(&self) -> (String, String, bool) {
        let trimmed = self.raw.trim_start();
        if "<think>".starts_with(trimmed) && !trimmed.is_empty() {
            return (String::new(), String::new(), true);
        }
        let Some(rest) = trimmed.strip_prefix("<think>") else {
            return (self.raw.clone(), String::new(), false);
        };
        match rest.find("</think>") {
            Some(end) => (rest[end + "</think>".len()..].trim_start().to_string(), rest[..end].to_string(), false),
            None => {
                let mut keep = rest.len();
                for cut in 1..="</think>".len().min(rest.len()) {
                    if rest.is_char_boundary(rest.len() - cut) && "</think>".starts_with(&rest[rest.len() - cut..]) {
                        keep = rest.len() - cut;
                    }
                }
                (String::new(), rest[..keep].to_string(), true)
            }
        }
    }

    fn push(&mut self, piece: &str, on: &mut dyn FnMut(Piece)) {
        self.raw.push_str(piece);
        let (text, reasoning, _) = self.parts();
        if reasoning.len() > self.sent_reasoning && reasoning.is_char_boundary(self.sent_reasoning) {
            on(Piece::Reasoning(&reasoning[self.sent_reasoning..]));
            self.sent_reasoning = reasoning.len();
        }
        if text.len() > self.sent_text && text.is_char_boundary(self.sent_text) {
            on(Piece::Text(&text[self.sent_text..]));
            self.sent_text = text.len();
        }
    }
}

struct Collect {
    reply: Reply,
    think: ThinkSplit,
    reasoning_field: String,
    calls: Vec<Call>,
}

impl Collect {
    fn new() -> Self {
        Self { reply: Reply::default(), think: ThinkSplit::default(), reasoning_field: String::new(), calls: Vec::new() }
    }

    fn call_at(&mut self, index: usize) -> &mut Call {
        while self.calls.len() <= index {
            self.calls.push(Call::default());
        }
        &mut self.calls[index]
    }

    fn take_calls(&mut self, list: &Value) {
        let Some(list) = list.as_array() else { return };
        for (position, piece) in list.iter().enumerate() {
            let index = piece["index"].as_u64().map(|i| i as usize).unwrap_or(position);
            let call = self.call_at(index);
            if let Some(id) = piece["id"].as_str().filter(|s| !s.is_empty()) {
                if call.id.is_empty() {
                    call.id = id.to_string();
                }
            }
            if let Some(name) = piece["function"]["name"].as_str().filter(|s| !s.is_empty()) {
                call.name.push_str(name);
            }
            match &piece["function"]["arguments"] {
                Value::String(part) => call.arguments.push_str(part),
                Value::Null => {}
                other => call.arguments.push_str(&other.to_string()),
            }
        }
    }

    fn take(&mut self, chunk: &Value, on: &mut dyn FnMut(Piece)) -> Result<(), ApiError> {
        if !chunk["error"].is_null() {
            let message = chunk["error"]["message"].as_str().map(String::from).unwrap_or_else(|| chunk["error"].to_string());
            return Err(ApiError::Other(message));
        }
        if let Some(usage) = chunk.get("usage").filter(|u| u.is_object()) {
            let input = usage["prompt_tokens"].as_i64().or_else(|| usage["input_tokens"].as_i64()).unwrap_or(0);
            let output = usage["completion_tokens"].as_i64().or_else(|| usage["output_tokens"].as_i64()).unwrap_or(0);
            if input > 0 || output > 0 {
                self.reply.usage = Some((input, output));
            }
        }
        let Some(choice) = chunk["choices"].as_array().and_then(|c| c.first()) else { return Ok(()) };
        let delta = if choice["delta"].is_object() { &choice["delta"] } else { &choice["message"] };
        for key in ["reasoning_content", "reasoning"] {
            if let Some(piece) = delta[key].as_str().filter(|s| !s.is_empty()) {
                self.reasoning_field.push_str(piece);
                on(Piece::Reasoning(piece));
                break;
            }
        }
        if let Some(piece) = delta["content"].as_str().filter(|s| !s.is_empty()) {
            self.think.push(piece, on);
        }
        self.take_calls(&delta["tool_calls"]);
        if let Some(finish) = choice["finish_reason"].as_str() {
            self.reply.finish = Some(finish.to_string());
        }
        Ok(())
    }

    fn finish(mut self) -> Reply {
        let (text, reasoning, open) = self.think.parts();
        self.reply.text = if open && text.is_empty() && reasoning.is_empty() { self.think.raw.clone() } else { text };
        self.reply.reasoning = if self.reasoning_field.is_empty() { reasoning } else { self.reasoning_field };
        let mut n = 0;
        self.reply.calls = self.calls.into_iter().filter(|c| !c.name.is_empty()).map(|mut c| {
            n += 1;
            if c.id.is_empty() {
                c.id = format!("call_{}_{n}", crate::core::now_ms());
            }
            c
        }).collect();
        self.reply
    }
}

pub fn stream(endpoint: &Endpoint, body: &Value, stop: &dyn Fn() -> bool, on: &mut dyn FnMut(Piece)) -> Result<Reply, ApiError> {
    let request = with_key(agent(None).post(url(&endpoint.base_url, "chat/completions")), endpoint)
        .header("Content-Type", "application/json")
        .header("Accept", "text/event-stream");
    let mut response = request.send(body.to_string()).map_err(|e| unreachable(endpoint, e))?;
    let status = response.status().as_u16();
    if status != 200 {
        return Err(ApiError::Status(status, read_error(&mut response)));
    }
    if stop() {
        return Err(ApiError::Cancelled);
    }
    let is_json = response.headers().get("content-type").and_then(|v| v.to_str().ok())
        .is_some_and(|t| t.contains("application/json"));
    let mut collect = Collect::new();
    let reader = response.into_body().into_reader();
    if is_json {
        let mut text = String::new();
        BufReader::new(reader).take(64 * 1024 * 1024).read_to_string(&mut text).map_err(|e| ApiError::Other(e.to_string()))?;
        let value: Value = serde_json::from_str(&text).map_err(|_| ApiError::Other("The API answer was not JSON.".into()))?;
        collect.take(&value, on)?;
        return Ok(collect.finish());
    }
    let mut lines = BufReader::new(reader);
    let mut line = String::new();
    let mut data = String::new();
    loop {
        if stop() {
            return Err(ApiError::Cancelled);
        }
        line.clear();
        let read = lines.read_line(&mut line).map_err(|e| ApiError::Other(format!("The answer stopped: {e}")))?;
        if read == 0 {
            break;
        }
        let text = line.trim_end_matches(['\r', '\n']);
        if text.is_empty() {
            data.clear();
            continue;
        }
        let Some(payload) = text.strip_prefix("data:") else { continue };
        let payload = payload.strip_prefix(' ').unwrap_or(payload);
        if payload.trim() == "[DONE]" {
            break;
        }
        if !data.is_empty() {
            data.push('\n');
        }
        data.push_str(payload);
        if let Ok(chunk) = serde_json::from_str::<Value>(&data) {
            data.clear();
            collect.take(&chunk, on)?;
        }
    }
    if stop() {
        return Err(ApiError::Cancelled);
    }
    Ok(collect.finish())
}

pub fn request_body(model: &str, messages: &[Value], tools: &[Value], max_output: u64, completion_field: bool, usage: bool) -> Value {
    let mut body = json!({
        "model": model,
        "messages": messages,
        "stream": true,
    });
    if usage {
        body["stream_options"] = json!({ "include_usage": true });
    }
    if !tools.is_empty() {
        body["tools"] = json!(tools);
    }
    if max_output > 0 {
        body[if completion_field { "max_completion_tokens" } else { "max_tokens" }] = json!(max_output);
    }
    body
}

#[cfg(test)]
mod tests {
    use super::*;

    fn feed(chunks: &[Value]) -> (Reply, String, String) {
        let mut collect = Collect::new();
        let (mut text, mut reasoning) = (String::new(), String::new());
        for chunk in chunks {
            collect.take(chunk, &mut |p| match p {
                Piece::Text(t) => text.push_str(t),
                Piece::Reasoning(r) => reasoning.push_str(r),
            }).unwrap();
        }
        (collect.finish(), text, reasoning)
    }

    fn delta(d: Value) -> Value {
        json!({ "choices": [{ "index": 0, "delta": d }] })
    }

    #[test]
    fn tool_calls_are_put_together_from_their_pieces() {
        let (reply, text, _) = feed(&[
            delta(json!({ "content": "Looking." })),
            delta(json!({ "tool_calls": [{ "index": 0, "id": "c1", "type": "function", "function": { "name": "read_file", "arguments": "{\"pa" } }] })),
            delta(json!({ "tool_calls": [{ "index": 0, "function": { "arguments": "th\":\"a.txt\"}" } }] })),
            delta(json!({ "tool_calls": [{ "index": 1, "function": { "name": "list_directory", "arguments": "{}" } }] })),
            json!({ "choices": [{ "index": 0, "delta": {}, "finish_reason": "tool_calls" }], "usage": { "prompt_tokens": 10, "completion_tokens": 5 } }),
        ]);
        assert_eq!(text, "Looking.");
        assert_eq!(reply.calls.len(), 2);
        assert_eq!(reply.calls[0], Call { id: "c1".into(), name: "read_file".into(), arguments: "{\"path\":\"a.txt\"}".into() });
        assert_eq!(reply.calls[1].name, "list_directory");
        assert!(!reply.calls[1].id.is_empty(), "a call without an id gets one");
        assert_eq!(reply.finish.as_deref(), Some("tool_calls"));
        assert_eq!(reply.usage, Some((10, 5)));
    }

    #[test]
    fn reasoning_comes_from_its_field_or_from_think_tags() {
        let (reply, text, reasoning) = feed(&[delta(json!({ "reasoning_content": "hmm" })), delta(json!({ "content": "ok" }))]);
        assert_eq!((text.as_str(), reasoning.as_str()), ("ok", "hmm"));
        assert_eq!((reply.text.as_str(), reply.reasoning.as_str()), ("ok", "hmm"));

        let (reply, text, reasoning) = feed(&[
            delta(json!({ "content": "<thi" })),
            delta(json!({ "content": "nk>plan it</th" })),
            delta(json!({ "content": "ink>\n\nDone." })),
        ]);
        assert_eq!(reasoning, "plan it");
        assert_eq!(text, "Done.");
        assert_eq!(reply.text, "Done.");
        assert_eq!(reply.reasoning, "plan it");
    }

    #[test]
    fn an_error_chunk_ends_the_answer() {
        let mut collect = Collect::new();
        let result = collect.take(&json!({ "error": { "message": "context too long" } }), &mut |_| {});
        assert!(matches!(result, Err(ApiError::Other(m)) if m == "context too long"));
    }

    #[test]
    fn error_bodies_give_their_message() {
        assert_eq!(error_message(r#"{"error":{"message":"bad key"}}"#), "bad key");
        assert_eq!(error_message(r#"{"detail":[{"msg":"field required"}]}"#), "field required");
        assert_eq!(error_message("plain"), "plain");
    }

    #[test]
    fn the_request_names_its_token_limit_as_the_server_wants() {
        let body = request_body("m", &[json!({"role":"user","content":"hi"})], &[], 100, false, true);
        assert_eq!(body["max_tokens"], 100);
        assert_eq!(body["stream_options"]["include_usage"], true);
        assert!(body.get("tools").is_none());
        let body = request_body("m", &[], &[json!({})], 100, true, false);
        assert_eq!(body["max_completion_tokens"], 100);
        assert!(body.get("stream_options").is_none());
    }

    #[test]
    fn urls_join_with_one_slash() {
        assert_eq!(url("http://h:5000/v1/", "/models"), "http://h:5000/v1/models");
        assert_eq!(url(" http://h/v1 ", "chat/completions"), "http://h/v1/chat/completions");
    }
}
