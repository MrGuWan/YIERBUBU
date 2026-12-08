use std::{
    collections::HashMap,
    fmt,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    extract::{
        ws::{Message, WebSocket},
        Query, State, WebSocketUpgrade,
    },
    http::{
        header::{self, HeaderMap, HeaderValue},
        Method, Request, StatusCode,
    },
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
    Json, Router,
};
use futures_util::{SinkExt, StreamExt};
use rand::Rng;
use serde::de::{Error as DeError, IgnoredAny, MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::{json, Value};
use tokio::sync::{mpsc, RwLock};

const ROOM_ALPHABET: &[u8] = b"ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ROOM_LENGTH: usize = 6;
const MAX_ACTIONS_PER_SECOND: u32 = 300;
const READ_TIMEOUT: Duration = Duration::from_secs(75);

const HOST_ROLE: &str = "布布";
const GUEST_ROLE: &str = "一二";

#[derive(Clone, Default)]
struct AppState {
    rooms: Arc<RwLock<HashMap<String, Room>>>,
}

struct Room {
    host: Option<Peer>,
    guest: Option<Peer>,
}

impl Room {
    fn is_empty(&self) -> bool {
        self.host.is_none() && self.guest.is_none()
    }

    fn other(&self, role: &str) -> Option<&Peer> {
        if role == HOST_ROLE {
            self.guest.as_ref()
        } else {
            self.host.as_ref()
        }
    }
}

struct Peer {
    tx: mpsc::UnboundedSender<String>,
}

#[derive(Debug)]
struct WsParams {
    room: String,
    peer: String,
}

impl<'de> Deserialize<'de> for WsParams {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct ParamsVisitor;

        impl<'de> Visitor<'de> for ParamsVisitor {
            type Value = WsParams;

            fn expecting(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
                formatter.write_str("a query string with room and peer")
            }

            fn visit_map<A>(self, mut map: A) -> Result<Self::Value, A::Error>
            where
                A: MapAccess<'de>,
            {
                let mut room = None;
                let mut peer = None;
                while let Some(key) = map.next_key::<String>()? {
                    match key.as_str() {
                        "room" => room = Some(map.next_value::<String>()?),
                        "peer" => peer = Some(map.next_value::<String>()?),
                        _ => {
                            let _: IgnoredAny = map.next_value()?;
                        }
                    }
                }
                Ok(WsParams {
                    room: room.ok_or_else(|| A::Error::missing_field("room"))?,
                    peer: peer.ok_or_else(|| A::Error::missing_field("peer"))?,
                })
            }
        }

        deserializer.deserialize_map(ParamsVisitor)
    }
}

#[tokio::main]
async fn main() {
    let state = AppState::default();
    let app = Router::new()
        .route("/health", get(health))
        .route("/rooms", post(create_room))
        .route("/ws", get(ws_handler))
        .layer(middleware::from_fn(cors_layer))
        .with_state(state);

    let addr = std::env::var("YIERBUBU_BACK_ADDR").unwrap_or_else(|_| "0.0.0.0:3030".into());
    let listener = tokio::net::TcpListener::bind(&addr)
        .await
        .expect("无法监听后端地址");
    println!("YIERBUBU 双桌宠中继已启动: ws://{addr}/ws");
    axum::serve(listener, app).await.expect("服务器运行失败");
}

fn apply_cors(headers: &mut HeaderMap) {
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_ORIGIN,
        HeaderValue::from_static("*"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_METHODS,
        HeaderValue::from_static("GET, POST, OPTIONS"),
    );
    headers.insert(
        header::ACCESS_CONTROL_ALLOW_HEADERS,
        HeaderValue::from_static("Content-Type"),
    );
    headers.insert(
        header::ACCESS_CONTROL_MAX_AGE,
        HeaderValue::from_static("86400"),
    );
}

async fn cors_layer(request: Request<Body>, next: Next) -> Response {
    if request.method() == Method::OPTIONS {
        let mut response = StatusCode::NO_CONTENT.into_response();
        apply_cors(response.headers_mut());
        return response;
    }
    let mut response = next.run(request).await;
    apply_cors(response.headers_mut());
    response
}

async fn health() -> Json<Value> {
    Json(json!({ "ok": true, "service": "yierbubu-relay" }))
}

async fn create_room(State(state): State<AppState>) -> Response {
    let rooms = state.rooms.read().await;
    let mut rng = rand::thread_rng();
    for _ in 0..64 {
        let code: String = (0..ROOM_LENGTH)
            .map(|_| ROOM_ALPHABET[rng.gen_range(0..ROOM_ALPHABET.len())] as char)
            .collect();
        if !rooms.contains_key(&code) {
            return Json(json!({ "room": code, "hostRole": HOST_ROLE })).into_response();
        }
    }
    error_response(StatusCode::SERVICE_UNAVAILABLE, "暂时无法分配房间码")
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    Query(params): Query<WsParams>,
    State(state): State<AppState>,
) -> Response {
    let Some(room) = normalize_room(&params.room) else {
        return error_response(StatusCode::BAD_REQUEST, "房间码必须是 6 位字母或数字");
    };
    let peer_id = params.peer.trim().chars().take(64).collect::<String>();
    if peer_id.is_empty() {
        return error_response(StatusCode::BAD_REQUEST, "缺少 peer 标识");
    }
    ws.on_upgrade(move |socket| handle_socket(socket, state, room, peer_id))
}

fn normalize_room(raw: &str) -> Option<String> {
    let room: String = raw
        .trim()
        .to_uppercase()
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .collect();
    (room.len() == ROOM_LENGTH).then_some(room)
}

fn error_response(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

async fn handle_socket(socket: WebSocket, state: AppState, room_code: String, peer_id: String) {
    let (mut sink, mut stream) = socket.split();
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let writer = tokio::spawn(async move {
        while let Some(text) = rx.recv().await {
            if sink.send(Message::Text(text)).await.is_err() {
                break;
            }
        }
    });

    let (role, peer_role) = {
        let mut rooms = state.rooms.write().await;
        let room = rooms.entry(room_code.clone()).or_insert_with(|| Room {
            host: None,
            guest: None,
        });
        let role = if room.host.is_none() {
            HOST_ROLE
        } else if room.guest.is_none() {
            GUEST_ROLE
        } else {
            drop(rooms);
            let _ = tx.send(json!({ "t": "error", "message": "房间已满，最多两人" }).to_string());
            writer.abort();
            return;
        };
        let peer = Peer { tx: tx.clone() };
        if role == HOST_ROLE {
            room.host = Some(peer);
        } else {
            room.guest = Some(peer);
        }
        let peer_role = if role == HOST_ROLE {
            GUEST_ROLE
        } else {
            HOST_ROLE
        };
        if let Some(other) = room.other(role) {
            let _ = other.tx.send(
                json!({
                    "t": "presence",
                    "event": "join",
                    "peer": peer_id,
                    "role": role,
                })
                .to_string(),
            );
        }
        (role, peer_role)
    };

    let _ = tx.send(
        json!({
            "t": "welcome",
            "room": room_code,
            "peer": peer_id,
            "role": role,
            "peerRole": peer_role,
        })
        .to_string(),
    );

    let mut window_start = Instant::now();
    let mut window_count = 0u32;

    loop {
        let message = match tokio::time::timeout(READ_TIMEOUT, stream.next()).await {
            Ok(Some(Ok(Message::Text(text)))) => text,
            Ok(Some(Ok(Message::Close(_)))) | Ok(Some(Err(_))) | Ok(None) | Err(_) => break,
            Ok(Some(_)) => continue,
        };

        let now = Instant::now();
        if now.duration_since(window_start) >= Duration::from_secs(1) {
            window_start = now;
            window_count = 0;
        }
        window_count += 1;
        if window_count > MAX_ACTIONS_PER_SECOND {
            let _ =
                tx.send(json!({ "t": "error", "message": "动作发送过于频繁，已断开" }).to_string());
            break;
        }

        let Ok(value) = serde_json::from_str::<Value>(&message) else {
            let _ = tx.send(json!({ "t": "error", "message": "消息格式错误" }).to_string());
            continue;
        };
        let Some(kind) = value.get("t").and_then(Value::as_str) else {
            continue;
        };
        if kind == "ping" {
            let _ = tx.send(json!({ "t": "pong", "serverTs": now_ms() }).to_string());
            continue;
        }
        if kind != "action" || !valid_action(value.get("action")) {
            continue;
        }

        let rooms = state.rooms.read().await;
        let Some(room) = rooms.get(&room_code) else {
            break;
        };
        let Some(other) = room.other(role) else {
            drop(rooms);
            continue;
        };
        let mut outgoing = value.clone();
        if let Some(object) = outgoing.as_object_mut() {
            object.insert("from".into(), json!(peer_id));
            object.insert("role".into(), json!(role));
            object.insert("serverTs".into(), json!(now_ms()));
        }
        let _ = other.tx.send(outgoing.to_string());
        drop(rooms);
    }

    {
        let mut rooms = state.rooms.write().await;
        if let Some(room) = rooms.get_mut(&room_code) {
            if role == HOST_ROLE {
                room.host = None;
            } else {
                room.guest = None;
            }
            if let Some(other) = room.other(role) {
                let _ = other.tx.send(
                    json!({
                        "t": "presence",
                        "event": "leave",
                        "peer": peer_id,
                        "role": role,
                    })
                    .to_string(),
                );
            }
            if room.is_empty() {
                rooms.remove(&room_code);
            }
        }
    }

    drop(tx);
    let _ = tokio::time::timeout(Duration::from_secs(2), writer).await;
}

fn valid_action(action: Option<&Value>) -> bool {
    let Some(action) = action else {
        return false;
    };
    let Some(kind) = action.get("t").and_then(Value::as_str) else {
        return false;
    };
    match kind {
        "key" => {
            action.get("code").is_some_and(Value::is_string)
                && action.get("down").is_some_and(Value::is_boolean)
        }
        "mouse" => number(action.get("dx")) && number(action.get("dy")),
        "activity" | "reset" | "entrance" | "exit" => true,
        "keyTap" => action.get("code").is_some_and(Value::is_string),
        "gesture" => {
            matches!(
                action.get("kind").and_then(Value::as_str),
                Some("headRub" | "cheekPinch")
            ) && action.get("active").is_some_and(Value::is_boolean)
                && number(action.get("x"))
                && number(action.get("y"))
        }
        "idle" => action.get("kind").is_some_and(Value::is_string),
        "idleEnd" => action.get("kind").is_some_and(Value::is_string),
        "character" => {
            matches!(
                action.get("from").and_then(Value::as_str),
                Some("一二" | "布布")
            ) && matches!(
                action.get("to").and_then(Value::as_str),
                Some("一二" | "布布")
            )
        }
        _ => false,
    }
}

fn number(value: Option<&Value>) -> bool {
    value.is_some_and(|v| v.is_number() && v.as_f64().is_some_and(|n| n.is_finite()))
}
