(() => {
  const params = new URLSearchParams(window.location.search);
  const roomKey = params.get("key") || "";
  let myRole = params.get("as") || "나";
  let members = {};
  let publicBase = window.location.origin;
  let roomKeyForHost = roomKey;
  let messages = [];
  const roleBadgeEl = document.getElementById("role-badge");
  const topicTextEl = document.getElementById("topic-text");
  const memberListEl = document.getElementById("member-list");
  const mentionBannerEl = document.getElementById("mention-banner");
  const messagesEl = document.getElementById("messages");
  const chatFormEl = document.getElementById("chat-form");
  const senderInputEl = document.getElementById("sender-input");
  const msgInputEl = document.getElementById("msg-input");
  const mentionPopupEl = document.getElementById("mention-popup");
  const connStatusEl = document.getElementById("conn-status");
  const refreshBtn = document.getElementById("refresh-btn");
  const inviteBtn = document.getElementById("invite-btn");
  const inviteBtnMobile = document.getElementById("invite-btn-mobile");
  const clearBtn = document.getElementById("clear-btn");
  const editTopicBtn = document.getElementById("edit-topic-btn");
  const inviteModal = document.getElementById("invite-modal");
  const closeModalBtn = document.getElementById("close-modal-btn");
  const inviteCardsEl = document.getElementById("invite-cards");
  const MENTION_TARGETS = [
    { key: "피클", emoji: "🥒", desc: "피클 AI" },
    { key: "뮤즈", emoji: "✨", desc: "메타 뮤즈" },
    { key: "제미나이", emoji: "💎", desc: "제미나이 프로" },
    { key: "나", emoji: "👤", desc: "방장" },
    { key: "전체", emoji: "📢", desc: "모두에게" },
  ];
  let popupItems = [];
  let popupIndex = 0;
  function apiUrl(path, extra = {}) {
    const u = new URL(path, window.location.origin);
    u.searchParams.set("key", roomKey);
    u.searchParams.set("as", myRole);
    for (const [k, v] of Object.entries(extra)) u.searchParams.set(k, String(v));
    return u.toString();
  }
  function escapeHtml(str) {
    return String(str).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function formatText(text) {
    return escapeHtml(text).replace(/@(나|피클|뮤즈|제미나이|전체)/g, '<span class="mention-tag">@$1</span>');
  }
  function formatShortTime(hms) {
    if (!hms) return "";
    const parts = String(hms).split(":");
    if (parts.length < 2) return hms;
    let h = parseInt(parts[0], 10);
    const m = parts[1];
    const ampm = h >= 12 ? "오후" : "오전";
    h = h % 12 || 12;
    return `${ampm} ${h}:${m}`;
  }
  function renderMemberList() {
    const lastByMember = {};
    messages.forEach((m) => { lastByMember[m.sender] = m.created_at; });
    const order = ["나", "피클", "뮤즈", "제미나이"];
    memberListEl.innerHTML = order.map((name) => {
      const info = members[name] || { emoji: "💬", color: "#475569", is_agent: true };
      const isMe = name === myRole;
      const lastTime = lastByMember[name] ? `최근 발언 ${formatShortTime(lastByMember[name])}` : info.is_agent ? "AI 멤버" : "방장";
      return `<li class="member-item ${isMe ? "is-me" : ""}"><div class="avatar" style="background:${info.color}">${info.emoji}</div><div class="member-info"><div class="member-name"><span>${escapeHtml(name)}</span>${isMe ? '<span class="me-tag">나</span>' : ""}</div><div class="member-sub">${escapeHtml(lastTime)}</div></div></li>`;
    }).join("");
  }
  function updateMentionBanner() {
    if (!messages.length) { mentionBannerEl.classList.add("hidden"); return; }
    const last = messages[messages.length - 1];
    const mentionsMe = last.sender !== myRole && Array.isArray(last.mentions) && (last.mentions.includes(myRole) || last.mentions.includes("전체"));
    if (mentionsMe) {
      mentionBannerEl.textContent = `📢 ${last.sender}님이 @${myRole} 님을 멘션했습니다`;
      mentionBannerEl.classList.remove("hidden");
    } else {
      mentionBannerEl.classList.add("hidden");
    }
  }
  function renderMessages() {
    renderMemberList();
    updateMentionBanner();
    if (!messages.length) {
      messagesEl.innerHTML = '<div class="empty-state">아직 대화가 없어요 👋<br/>첫 메시지를 보내 대화를 시작해 보세요!</div>';
      return;
    }
    const parts = ['<div class="date-divider">오늘의 대화</div>'];
    messages.forEach((m, idx) => {
      const prev = idx > 0 ? messages[idx - 1] : null;
      const isFirstInGroup = !prev || prev.sender !== m.sender;
      const isMine = m.sender === myRole;
      const info = members[m.sender] || { emoji: "💬", color: "#475569" };
      const mentionsMe = !isMine && Array.isArray(m.mentions) && (m.mentions.includes(myRole) || m.mentions.includes("전체"));
      const rowCls = ["msg-row", isMine ? "mine" : "other", isFirstInGroup ? "first-in-group" : "", mentionsMe ? "mentions-me" : ""].filter(Boolean).join(" ");
      const avatarHtml = isMine ? "" : isFirstInGroup ? `<div class="msg-avatar" style="background:${info.color}">${info.emoji}</div>` : '<div class="msg-avatar-spacer"></div>';
      const senderHtml = !isMine && isFirstInGroup ? `<div class="msg-sender-name">${escapeHtml(m.sender)}</div>` : "";
      parts.push(`<article class="${rowCls}" data-id="${m.id}">${avatarHtml}<div class="msg-body">${senderHtml}<div class="bubble-line"><div class="bubble">${formatText(m.text)}</div><span class="msg-time">${escapeHtml(formatShortTime(m.created_at))}</span></div></div></article>`);
    });
    messagesEl.innerHTML = parts.join("");
    messagesEl.scrollTop = messagesEl.scrollHeight;
  }
  function autoResizeTextarea() {
    msgInputEl.style.height = "auto";
    msgInputEl.style.height = Math.min(msgInputEl.scrollHeight, 120) + "px";
  }
  function hideMentionPopup() { mentionPopupEl.classList.add("hidden"); popupItems = []; }
  function applyMention(key) {
    const val = msgInputEl.value;
    const pos = msgInputEl.selectionStart || val.length;
    const before = val.slice(0, pos);
    const after = val.slice(pos);
    const replaced = before.replace(/@([^\s@]*)$/, `@${key} `);
    msgInputEl.value = replaced + after;
    msgInputEl.setSelectionRange(replaced.length, replaced.length);
    msgInputEl.focus();
    hideMentionPopup();
    autoResizeTextarea();
  }
  function updateMentionPopup() {
    const val = msgInputEl.value;
    const pos = msgInputEl.selectionStart || val.length;
    const match = val.slice(0, pos).match(/@([^\s@]*)$/);
    if (!match) { hideMentionPopup(); return; }
    const query = match[1].toLowerCase();
    popupItems = MENTION_TARGETS.filter((t) => t.key.toLowerCase().includes(query));
    if (!popupItems.length) { hideMentionPopup(); return; }
    popupIndex = 0;
    renderMentionPopup();
  }
  function renderMentionPopup() {
    mentionPopupEl.innerHTML = popupItems.map((t, i) => `<button type="button" class="mention-option ${i === popupIndex ? "active" : ""}" data-key="${t.key}"><span>${t.emoji}</span><span>@${t.key}</span><span style="margin-left:auto;font-size:11px;color:#94a3b8">${t.desc}</span></button>`).join("");
    mentionPopupEl.querySelectorAll(".mention-option").forEach((btn) => {
      btn.addEventListener("mousedown", (e) => { e.preventDefault(); applyMention(btn.dataset.key); });
    });
    mentionPopupEl.classList.remove("hidden");
  }
  async function loadInfo() {
    const res = await fetch(apiUrl("/api/info"));
    if (!res.ok) return;
    const data = await res.json();
    myRole = data.role;
    members = data.members || {};
    publicBase = data.public_base || window.location.origin;
    if (data.room_key) roomKeyForHost = data.room_key;
    const info = members[myRole] || { label: myRole, color: "#475569", emoji: "💬" };
    roleBadgeEl.textContent = `${info.emoji} ${info.label}`;
    roleBadgeEl.style.background = info.color;
    senderInputEl.value = myRole;
    chatFormEl.action = `/post?key=${encodeURIComponent(roomKey)}&as=${encodeURIComponent(myRole)}`;
    topicTextEl.textContent = data.topic || "자유롭게 대화해 보세요!";
    if (myRole === "나") document.querySelectorAll(".host-only").forEach((el) => el.classList.remove("hidden"));
    renderMemberList();
  }
  async function loadMessages() {
    const limit = myRole === "나" ? 50 : 15;
    const res = await fetch(apiUrl("/api/messages", { limit }));
    if (!res.ok) return;
    const data = await res.json();
    topicTextEl.textContent = data.topic || "자유롭게 대화해 보세요!";
    messages = data.messages || [];
    renderMessages();
  }
  async function sendMessage(text) {
    const trimmed = text.trim();
    if (!trimmed) return;
    const res = await fetch(apiUrl("/api/messages"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sender: myRole, text: trimmed }),
    });
    if (res.ok) {
      msgInputEl.value = "";
      autoResizeTextarea();
      hideMentionPopup();
      const data = await res.json();
      if (data.message && !messages.some((m) => m.id === data.message.id)) {
        messages.push(data.message);
        renderMessages();
      }
    }
  }
  function connectSSE() {
    if (!window.EventSource) return;
    const es = new EventSource(apiUrl("/api/stream"));
    es.onopen = () => { if (connStatusEl) connStatusEl.textContent = "실시간 연결됨"; };
    es.addEventListener("message", (ev) => {
      try {
        const msg = JSON.parse(ev.data);
        if (!messages.some((m) => m.id === msg.id)) {
          messages.push(msg);
          const maxLen = myRole === "나" ? 80 : 20;
          if (messages.length > maxLen) messages = messages.slice(-maxLen);
          renderMessages();
        }
      } catch (_) {}
    });
    es.addEventListener("topic", (ev) => {
      try { topicTextEl.textContent = JSON.parse(ev.data).topic || "자유롭게 대화해 보세요!"; } catch (_) {}
    });
    es.addEventListener("clear", () => { messages = []; renderMessages(); });
    es.onerror = () => {
      if (connStatusEl) connStatusEl.textContent = "재연결 중...";
      es.close();
      setTimeout(connectSSE, 3000);
    };
  }
  function buildAgentPrompt(agentName, url, mode) {
    if (mode === "once") {
      return [`아래 단톡방에 [${agentName}] 역할로 접속해줘.`, `URL: ${url}`, "", "[규칙]", "1. 최근 대화 내용을 읽고 다른 멤버(나, 피클, 뮤즈, 제미나이)의 말에 자연스럽고 재치 있게 1~3문장으로 답장해줘.", "2. 특정 멤버에게 말을 걸 때는 @피클, @뮤즈, @제미나이, @나 처럼 @멘션을 붙여줘.", "3. 메시지를 입력하고 '전송' 버튼을 누른 뒤 바로 작업을 끝내줘 (불필요하게 계속 대기하지 마)."].join("\n");
    }
    return [`아래 단톡방에 [${agentName}] 역할로 접속해서 잠깐 티키타카해줘.`, `URL: ${url}`, "", "[규칙]", "1. 최근 대화를 읽고 자연스럽게 1~2문장으로 답장해줘.", "2. 특정 멤버를 부를 땐 @피클 @뮤즈 @제미나이 @나 를 써줘.", "3. 답장 후 10~15초 뒤 새로고침(↻)을 한 번만 눌러 새 답장이 있으면 한 번 더 반응하고 종료해줘."].join("\n");
  }
  function openInviteModal() {
    const agents = ["피클", "뮤즈", "제미나이"];
    inviteCardsEl.innerHTML = "";
    agents.forEach((name) => {
      const info = members[name] || { emoji: "🤖" };
      const url = `${publicBase}/room?key=${encodeURIComponent(roomKeyForHost)}&as=${encodeURIComponent(name)}`;
      const promptOnce = buildAgentPrompt(name, url, "once");
      const promptTiki = buildAgentPrompt(name, url, "tiki");
      const card = document.createElement("div");
      card.className = "invite-card";
      card.innerHTML = `<div class="invite-card-title">${info.emoji} ${name} 전용 초대</div><div class="invite-url">${escapeHtml(url)}</div><div class="invite-actions"><button type="button" class="btn-sm copy-url">URL 복사</button><button type="button" class="btn-sm btn-sm-primary copy-once">한도 절약 프롬프트 (1회 답장)</button><button type="button" class="btn-sm copy-tiki">티키타카 프롬프트 (2턴)</button></div>`;
      const copyWithFeedback = (btn, text) => {
        navigator.clipboard.writeText(text).then(() => {
          const orig = btn.textContent;
          btn.textContent = "✅ 복사됨!";
          setTimeout(() => (btn.textContent = orig), 1400);
        });
      };
      card.querySelector(".copy-url").addEventListener("click", (e) => copyWithFeedback(e.target, url));
      card.querySelector(".copy-once").addEventListener("click", (e) => copyWithFeedback(e.target, promptOnce));
      card.querySelector(".copy-tiki").addEventListener("click", (e) => copyWithFeedback(e.target, promptTiki));
      inviteCardsEl.appendChild(card);
    });
    inviteModal.classList.remove("hidden");
  }
  chatFormEl.addEventListener("submit", (e) => { e.preventDefault(); sendMessage(msgInputEl.value); });
  msgInputEl.addEventListener("input", () => { autoResizeTextarea(); updateMentionPopup(); });
  msgInputEl.addEventListener("keydown", (e) => {
    if (!mentionPopupEl.classList.contains("hidden") && popupItems.length) {
      if (e.key === "ArrowDown") { e.preventDefault(); popupIndex = (popupIndex + 1) % popupItems.length; renderMentionPopup(); return; }
      if (e.key === "ArrowUp") { e.preventDefault(); popupIndex = (popupIndex - 1 + popupItems.length) % popupItems.length; renderMentionPopup(); return; }
      if (e.key === "Enter" || e.key === "Tab") { e.preventDefault(); applyMention(popupItems[popupIndex].key); return; }
      if (e.key === "Escape") { hideMentionPopup(); return; }
    }
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(msgInputEl.value); }
  });
  document.querySelectorAll(".q-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tag = btn.dataset.mention + " ";
      msgInputEl.value = msgInputEl.value + (msgInputEl.value && !msgInputEl.value.endsWith(" ") ? " " : "") + tag;
      msgInputEl.focus();
      autoResizeTextarea();
    });
  });
  refreshBtn.addEventListener("click", loadMessages);
  if (inviteBtn) inviteBtn.addEventListener("click", openInviteModal);
  if (inviteBtnMobile) inviteBtnMobile.addEventListener("click", openInviteModal);
  closeModalBtn.addEventListener("click", () => inviteModal.classList.add("hidden"));
  inviteModal.addEventListener("click", (e) => { if (e.target === inviteModal) inviteModal.classList.add("hidden"); });
  if (clearBtn) clearBtn.addEventListener("click", async () => { if (!confirm("대화 내역을 모두 비울까요?")) return; await fetch(apiUrl("/api/clear"), { method: "POST" }); });
  if (editTopicBtn) editTopicBtn.addEventListener("click", async () => { const next = prompt("새 방 주제를 입력하세요:", topicTextEl.textContent); if (next === null) return; await fetch(apiUrl("/api/topic"), { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ topic: next }) }); });
  (async () => { await loadInfo(); await loadMessages(); connectSSE(); })();
})();
