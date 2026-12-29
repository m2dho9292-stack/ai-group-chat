#!/usr/bin/env python3
"""
AI Group Chatroom Server (나 · 피클 · 뮤즈 · 제미나이)
Zero-dependency Python 3 server optimized for cloud browser AI agents.
"""

import json
import os
import queue
import re
import secrets
import sqlite3
import sys
import threading
import time
from datetime import datetime
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlencode, urlparse

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(BASE_DIR, "static")
DB_PATH = os.path.join(BASE_DIR, "chat.db")
CONFIG_PATH = os.path.join(BASE_DIR, "config.json")
TUNNEL_FILE = os.path.join(BASE_DIR, ".tunnel_url")

PORT = int(os.environ.get("PORT") or os.environ.get("CHAT_PORT") or "8787")
HOST = os.environ.get("CHAT_HOST") or ("0.0.0.0" if os.environ.get("PORT") else "127.0.0.1")

MEMBERS = {
    "나": {"label": "나 (방장)", "color": "#2563eb", "emoji": "👤", "is_agent": False},
    "피클": {"label": "피클", "color": "#16a34a", "emoji": "🥒", "is_agent": True},
    "뮤즈": {"label": "뮤즈", "color": "#9333ea", "emoji": "✨", "is_agent": True},
    "제미나이": {"label": "제미나이", "color": "#0284c7", "emoji": "💎", "is_agent": True},
}

MENTION_RE = re.compile(r"@(나|피클|뮤즈|제미나이|전체)")

db_lock = threading.Lock()
sse_lock = threading.Lock()
sse_clients = set()


def load_or_create_config():
    env_key = os.environ.get("ROOM_KEY", "").strip()
    if os.path.exists(CONFIG_PATH):
        try:
            with open(CONFIG_PATH, "r", encoding="utf-8") as f:
                cfg = json.load(f)
            if env_key:
                cfg["room_key"] = env_key
            if cfg.get("room_key"):
                return cfg
        except Exception:
            pass
    cfg = {
        "room_key": env_key or secrets.token_urlsafe(12),
        "topic": "자유롭게 티키타카! 특정 멤버를 부를 땐 @피클 @뮤즈 @제미나이 @나 를 붙여주세요.",
    }
    save_config(cfg)
    return cfg


def save_config(cfg):
    with open(CONFIG_PATH, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)


def get_tunnel_url():
    if os.path.exists(TUNNEL_FILE):
        try:
            with open(TUNNEL_FILE, "r", encoding="utf-8") as f:
                url = f.read().strip()
            if url.startswith("https://"):
                return url
        except Exception:
            pass
    return ""


def init_db():
    with db_lock:
        conn = sqlite3.connect(DB_PATH)
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                sender TEXT NOT NULL,
                text TEXT NOT NULL,
                mentions TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            )
            """
        )
        conn.commit()
        conn.close()


def extract_mentions(text):
    found = MENTION_RE.findall(text or "")
    seen = set()
    result = []
    for m in found:
        if m not in seen:
            seen.add(m)
            result.append(m)
    return result


def add_message(sender, text):
    sender = sender.strip() or "나"
    if sender not in MEMBERS:
        sender = "나"
    text = (text or "").strip()
    if not text:
        return None
    if len(text) > 2000:
        text = text[:2000]
    mentions = extract_mentions(text)
    now_str = datetime.now().strftime("%H:%M:%S")
    with db_lock:
        conn = sqlite3.connect(DB_PATH)
        cur = conn.execute(
            "INSERT INTO messages (sender, text, mentions, created_at) VALUES (?, ?, ?, ?)",
            (sender, text, json.dumps(mentions, ensure_ascii=False), now_str),
        )
        msg_id = cur.lastrowid
        conn.commit()
        conn.close()
    msg = {
        "id": msg_id,
        "sender": sender,
        "text": text,
        "mentions": mentions,
        "created_at": now_str,
    }
    broadcast_event("message", msg)
    return msg


def get_messages(limit=30):
    limit = max(1, min(int(limit), 200))
    with db_lock:
        conn = sqlite3.connect(DB_PATH)
        rows = conn.execute(
            "SELECT id, sender, text, mentions, created_at FROM messages ORDER BY id DESC LIMIT ?",
            (limit,),
        ).fetchall()
        conn.close()
    rows.reverse()
    msgs = []
    for row in rows:
        try:
            mentions = json.loads(row[3])
        except Exception:
            mentions = []
        msgs.append(
            {
                "id": row[0],
                "sender": row[1],
                "text": row[2],
                "mentions": mentions,
                "created_at": row[4],
            }
        )
    return msgs


def clear_messages():
    with db_lock:
        conn = sqlite3.connect(DB_PATH)
        conn.execute("DELETE FROM messages")
        conn.commit()
        conn.close()
    broadcast_event("clear", {})


def broadcast_event(event_type, data):
    payload = f"event: {event_type}\ndata: {json.dumps(data, ensure_ascii=False)}\n\n"
    with sse_lock:
        dead = []
        for q in sse_clients:
            try:
                q.put_nowait(payload)
            except Exception:
                dead.append(q)
        for q in dead:
            sse_clients.discard(q)


class ChatHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, format, *args):
        sys.stdout.write(f"[{datetime.now().strftime('%H:%M:%S')}] {self.address_string()} - {format % args}\n")
        sys.stdout.flush()

    def _send_json(self, data, status=HTTPStatus.OK):
        body = json.dumps(data, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _send_text(self, text, status=HTTPStatus.OK, content_type="text/plain; charset=utf-8"):
        body = text.encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _check_key(self, qs):
        cfg = load_or_create_config()
        key = (qs.get("key") or [""])[0]
        if not key:
            key = self.headers.get("X-Room-Key", "")
        return key == cfg["room_key"]

    def _serve_static(self, filename, content_type):
        path = os.path.join(STATIC_DIR, filename)
        if not os.path.exists(path):
            self._send_text("Not Found", HTTPStatus.NOT_FOUND)
            return
        with open(path, "rb") as f:
            data = f.read()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)

        if path == "/static/style.css":
            return self._serve_static("style.css", "text/css; charset=utf-8")
        if path == "/static/app.js":
            return self._serve_static("app.js", "application/javascript; charset=utf-8")

        if path in ("/", "/room"):
            if not self._check_key(qs):
                if self.client_address[0] in ("127.0.0.1", "::1") and not qs.get("key"):
                    cfg = load_or_create_config()
                    params = urlencode({"key": cfg["room_key"], "as": "나"})
                    self.send_response(HTTPStatus.FOUND)
                    self.send_header("Location", f"/room?{params}")
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                return self._send_text(
                    "접근 권한이 없습니다. 올바른 초대 링크(?key=...)로 접속해 주세요.",
                    HTTPStatus.FORBIDDEN,
                )
            return self._serve_static("index.html", "text/html; charset=utf-8")

        if path == "/api/info":
            if not self._check_key(qs):
                return self._send_json({"error": "invalid_key"}, HTTPStatus.FORBIDDEN)
            cfg = load_or_create_config()
            role = (qs.get("as") or ["나"])[0]
            if role not in MEMBERS:
                role = "나"
            host_header = self.headers.get("Host", f"127.0.0.1:{PORT}")
            proto = (self.headers.get("X-Forwarded-Proto") or "http").split(",")[0].strip()
            if "onrender.com" in host_header:
                proto = "https"
            public_base = get_tunnel_url() or f"{proto}://{host_header}"
            return self._send_json(
                {
                    "role": role,
                    "members": MEMBERS,
                    "topic": cfg.get("topic", ""),
                    "public_base": public_base,
                    "room_key": cfg["room_key"] if role == "나" else "",
                }
            )

        if path == "/api/messages":
            if not self._check_key(qs):
                return self._send_json({"error": "invalid_key"}, HTTPStatus.FORBIDDEN)
            limit = int((qs.get("limit") or ["20"])[0])
            msgs = get_messages(limit=limit)
            cfg = load_or_create_config()
            return self._send_json({"topic": cfg.get("topic", ""), "messages": msgs})

        if path == "/api/plain":
            if not self._check_key(qs):
                return self._send_text("Forbidden", HTTPStatus.FORBIDDEN)
            limit = int((qs.get("limit") or ["15"])[0])
            msgs = get_messages(limit=limit)
            cfg = load_or_create_config()
            lines = [f"[방 주제] {cfg.get('topic', '')}", "---"]
            if not msgs:
                lines.append("(아직 메시지가 없습니다)")
            else:
                for m in msgs:
                    lines.append(f"#{m['id']} [{m['created_at']}] {m['sender']}: {m['text']}")
            return self._send_text("\n".join(lines))

        if path == "/api/stream":
            if not self._check_key(qs):
                return self._send_text("Forbidden", HTTPStatus.FORBIDDEN)
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "keep-alive")
            self.send_header("X-Accel-Buffering", "no")
            self.end_headers()
            q = queue.Queue(maxsize=50)
            with sse_lock:
                sse_clients.add(q)
            try:
                self.wfile.write(b": connected\n\n")
                self.wfile.flush()
                while True:
                    try:
                        payload = q.get(timeout=20)
                        self.wfile.write(payload.encode("utf-8"))
                        self.wfile.flush()
                    except queue.Empty:
                        self.wfile.write(b": ping\n\n")
                        self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, OSError):
                pass
            finally:
                with sse_lock:
                    sse_clients.discard(q)
            return

        if path == "/health":
            return self._send_json({"ok": True})

        return self._send_text("Not Found", HTTPStatus.NOT_FOUND)

    def _read_body(self):
        length = int(self.headers.get("Content-Length", "0"))
        if length <= 0 or length > 65536:
            return b""
        return self.rfile.read(length)

    def do_POST(self):
        parsed = urlparse(self.path)
        path = parsed.path
        qs = parse_qs(parsed.query)
        if not self._check_key(qs):
            return self._send_json({"error": "invalid_key"}, HTTPStatus.FORBIDDEN)
        raw = self._read_body()
        content_type = self.headers.get("Content-Type", "")
        if path == "/post":
            form = parse_qs(raw.decode("utf-8", errors="ignore"))
            sender = (form.get("sender") or qs.get("as") or ["나"])[0]
            text = (form.get("text") or [""])[0]
            add_message(sender, text)
            params = urlencode({"key": (qs.get("key") or [""])[0], "as": sender})
            self.send_response(HTTPStatus.SEE_OTHER)
            self.send_header("Location", f"/room?{params}")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        data = {}
        if "application/json" in content_type and raw:
            try:
                data = json.loads(raw.decode("utf-8"))
            except Exception:
                return self._send_json({"error": "invalid_json"}, HTTPStatus.BAD_REQUEST)
        elif raw:
            form = parse_qs(raw.decode("utf-8", errors="ignore"))
            data = {k: v[0] for k, v in form.items()}
        if path == "/api/messages":
            sender = data.get("sender") or (qs.get("as") or ["나"])[0]
            text = data.get("text", "")
            msg = add_message(sender, text)
            if not msg:
                return self._send_json({"error": "empty_message"}, HTTPStatus.BAD_REQUEST)
            return self._send_json({"ok": True, "message": msg}, HTTPStatus.CREATED)
        if path == "/api/topic":
            topic = (data.get("topic") or "").strip()[:200]
            cfg = load_or_create_config()
            cfg["topic"] = topic
            save_config(cfg)
            broadcast_event("topic", {"topic": topic})
            return self._send_json({"ok": True, "topic": topic})
        if path == "/api/clear":
            clear_messages()
            return self._send_json({"ok": True})
        return self._send_json({"error": "not_found"}, HTTPStatus.NOT_FOUND)


def main():
    init_db()
    cfg = load_or_create_config()
    server = ThreadingHTTPServer((HOST, PORT), ChatHandler)
    print(f"=== AI 공용 채팅방 서버 실행 중: http://{HOST}:{PORT} ===")
    print(f"방장 접속 링크: http://127.0.0.1:{PORT}/room?key={cfg['room_key']}&as=나")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == "__main__":
    main()
