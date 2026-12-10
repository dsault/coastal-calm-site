(function () {
  "use strict";

  if (window.__ddccChatLoaded) return;
  window.__ddccChatLoaded = true;

  var PHONE = "+63 956 172 9081";
  var EMAIL = "info@coastal-calm.com";
  var BOOKING_URL = "https://letsbook.me/booking/ddcoastalcalmresort";
  var MESSENGER_URL = "https://m.me/61582908533946";
  var FACEBOOK_URL = "https://www.facebook.com/profile.php?id=61582908533946";
  var SITE_URL = "https://coastal-calm.com/";
  var STORAGE_KEY = "ddcc-guest-chat-v1";
  var FALLBACK =
    "Our chat assistant is not available right now. Please call or WhatsApp " +
    PHONE +
    ", email " +
    EMAIL +
    ", or message us on Messenger at " +
    MESSENGER_URL +
    ". You can still book at " +
    BOOKING_URL +
    ".";

  var CHIPS = [
    { label: "Rooms & Rates", text: "What rooms and rates do you have?" },
    { label: "January Special", text: "What is the January special?" },
    { label: "How to Book", text: "How do I book?" },
    { label: "Getting Here", text: "How do I get to the resort?" },
  ];

  function loadState() {
    try {
      var raw = sessionStorage.getItem(STORAGE_KEY);
      if (!raw) return { sessionId: newId(), messages: [] };
      var parsed = JSON.parse(raw);
      var messages = Array.isArray(parsed.messages) ? parsed.messages : [];
      var clean = [];
      for (var i = 0; i < messages.length && clean.length < 24; i++) {
        var item = messages[i];
        if (!item || (item.role !== "user" && item.role !== "assistant")) continue;
        if (typeof item.content !== "string" || !item.content.trim()) continue;
        var kept = { role: item.role, content: item.content.slice(0, 4000) };
        if (typeof item.image === "string" && /^https:\/\/coastal-calm\.com\/images\//.test(item.image)) kept.image = item.image;
        clean.push(kept);
      }
      var sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : newId();
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(sessionId)) sessionId = newId();
      return { sessionId: sessionId, messages: clean };
    } catch (err) {
      return { sessionId: newId(), messages: [] };
    }
  }

  function newId() {
    if (window.crypto && typeof crypto.randomUUID === "function") {
      return crypto.randomUUID();
    }
    return "s" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }

  function saveState(state) {
    try {
      sessionStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ sessionId: state.sessionId, messages: state.messages.slice(-24) }),
      );
    } catch (err) {
      /* sessionStorage can be blocked. The chat still works for this page view. */
    }
  }

  function ensureStyles() {
    if (document.getElementById("cc-chat-styles")) return;
    var link = document.createElement("link");
    link.id = "cc-chat-styles";
    link.rel = "stylesheet";
    link.href = "/assets/chat-widget.css";
    document.head.appendChild(link);
  }

  function appendRichText(parent, text) {
    var tokens = [BOOKING_URL, MESSENGER_URL, FACEBOOK_URL, SITE_URL, EMAIL, PHONE];
    var remaining = text;
    while (remaining.length) {
      var nextIndex = -1;
      var nextToken = "";
      for (var i = 0; i < tokens.length; i++) {
        var at = remaining.indexOf(tokens[i]);
        if (at !== -1 && (nextIndex === -1 || at < nextIndex)) {
          nextIndex = at;
          nextToken = tokens[i];
        }
      }
      if (nextIndex === -1) {
        parent.appendChild(document.createTextNode(remaining));
        return;
      }
      if (nextIndex > 0) parent.appendChild(document.createTextNode(remaining.slice(0, nextIndex)));
      var anchor = document.createElement("a");
      if (nextToken === EMAIL) {
        anchor.href = "mailto:" + EMAIL;
      } else if (nextToken === PHONE) {
        anchor.href = "tel:+639561729081";
      } else {
        anchor.href = nextToken;
        anchor.target = "_blank";
        anchor.rel = "noopener noreferrer";
      }
      anchor.textContent = nextToken;
      parent.appendChild(anchor);
      remaining = remaining.slice(nextIndex + nextToken.length);
    }
  }

  ensureStyles();

  var state = loadState();
  var open = false;
  var busy = false;

  var root = document.createElement("div");
  root.className = "cc-chat-root";

  var panel = document.createElement("section");
  panel.className = "cc-chat-panel";
  panel.hidden = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "false");
  panel.setAttribute("aria-labelledby", "cc-chat-title");

  var header = document.createElement("div");
  header.className = "cc-chat-header";

  var title = document.createElement("h2");
  title.className = "cc-chat-title";
  title.id = "cc-chat-title";
  title.appendChild(document.createTextNode("D&D Coastal Calm"));
  var subtitle = document.createElement("span");
  subtitle.textContent = "Guest chat";
  title.appendChild(subtitle);

  var actions = document.createElement("div");
  actions.className = "cc-chat-header-actions";

  var book = document.createElement("a");
  book.className = "cc-chat-book";
  book.href = BOOKING_URL;
  book.target = "_blank";
  book.rel = "noopener noreferrer";
  book.textContent = "Book Now";

  var closeBtn = document.createElement("button");
  closeBtn.className = "cc-chat-close";
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close chat");
  closeBtn.textContent = "\u00d7";

  actions.appendChild(book);
  actions.appendChild(closeBtn);
  header.appendChild(title);
  header.appendChild(actions);

  var log = document.createElement("div");
  log.className = "cc-chat-log";
  log.setAttribute("aria-live", "polite");

  var greeting = document.createElement("p");
  greeting.className = "cc-chat-greeting";
  greeting.textContent = "Hello. Ask us about rooms, the January special, or how to get here.";
  log.appendChild(greeting);

  var chips = document.createElement("div");
  chips.className = "cc-chat-chips";
  chips.setAttribute("role", "group");
  chips.setAttribute("aria-label", "Suggested questions");

  var form = document.createElement("form");
  form.className = "cc-chat-form";

  var input = document.createElement("textarea");
  input.rows = 2;
  input.maxLength = 2000;
  input.placeholder = "Type a message";
  input.setAttribute("aria-label", "Message");

  var send = document.createElement("button");
  send.className = "cc-chat-send";
  send.type = "submit";
  send.textContent = "Send";

  form.appendChild(input);
  form.appendChild(send);

  panel.appendChild(header);
  panel.appendChild(log);
  panel.appendChild(chips);
  panel.appendChild(form);

  var launcher = document.createElement("button");
  launcher.className = "cc-chat-launcher";
  launcher.type = "button";
  launcher.setAttribute("aria-expanded", "false");
  launcher.setAttribute("aria-controls", "cc-chat-title");
  launcher.setAttribute("aria-label", "Chat with us");
  var icon = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  icon.setAttribute("viewBox", "0 0 24 24");
  icon.setAttribute("aria-hidden", "true");
  icon.setAttribute("focusable", "false");
  var iconPath = document.createElementNS("http://www.w3.org/2000/svg", "path");
  iconPath.setAttribute("fill", "currentColor");
  iconPath.setAttribute(
    "d",
    "M5 5.5A3.5 3.5 0 0 1 8.5 2h7A3.5 3.5 0 0 1 19 5.5v7A3.5 3.5 0 0 1 15.5 16H12l-4.2 3.2c-.7.5-1.8 0-1.8-.9V16A3.5 3.5 0 0 1 5 12.5v-7Z",
  );
  icon.appendChild(iconPath);
  launcher.appendChild(icon);
  var launcherLabel = document.createElement("span");
  launcherLabel.className = "cc-chat-launcher-label";
  launcherLabel.textContent = "Chat with us";
  launcher.appendChild(launcherLabel);

  CHIPS.forEach(function (chip) {
    var button = document.createElement("button");
    button.type = "button";
    button.textContent = chip.label;
    button.addEventListener("click", function () {
      if (busy) return;
      input.value = chip.text;
      submitMessage();
    });
    chips.appendChild(button);
  });

  function render() {
    while (log.firstChild) log.removeChild(log.firstChild);
    if (!state.messages.length) log.appendChild(greeting);
    state.messages.forEach(function (message) {
      var row = document.createElement("div");
      row.className = "cc-chat-row cc-chat-row-" + message.role;
      var bubble = document.createElement("div");
      bubble.className = "cc-chat-bubble";
      appendRichText(bubble, message.content);
      if (message.image && /^https:\/\/coastal-calm\.com\/images\//.test(message.image)) {
        var link = document.createElement("a");
        link.href = message.image;
        link.target = "_blank";
        link.rel = "noopener noreferrer";
        var img = document.createElement("img");
        img.src = message.image;
        img.alt = "December Opening Special rates card";
        img.loading = "lazy";
        img.style.display = "block";
        img.style.maxWidth = "100%";
        img.style.marginTop = "8px";
        img.style.borderRadius = "8px";
        link.appendChild(img);
        bubble.appendChild(link);
      }
      row.appendChild(bubble);
      log.appendChild(row);
    });
    if (busy) {
      var pending = document.createElement("p");
      pending.className = "cc-chat-pending";
      pending.textContent = "Writing a reply...";
      log.appendChild(pending);
    }
    log.scrollTop = log.scrollHeight;
  }

  function setOpen(next) {
    open = next;
    panel.hidden = !open;
    launcher.setAttribute("aria-expanded", open ? "true" : "false");
    launcher.setAttribute("aria-label", open ? "Close chat" : "Chat with us");
    launcherLabel.textContent = open ? "Close chat" : "Chat with us";
    if (open) input.focus();
  }

  function pushMessage(role, content, imageUrl) {
    var entry = { role: role, content: content };
    if (imageUrl && /^https:\/\/coastal-calm\.com\/images\//.test(imageUrl)) entry.image = imageUrl;
    state.messages.push(entry);
    if (state.messages.length > 24) state.messages = state.messages.slice(-24);
    saveState(state);
    render();
  }

  async function submitMessage() {
    var text = input.value.trim();
    if (!text || busy) return;
    input.value = "";
    pushMessage("user", text);
    busy = true;
    send.disabled = true;
    input.disabled = true;
    render();

    var outbound = state.messages
      .filter(function (message) {
        return message.role === "user" || message.role === "assistant";
      })
      .slice(-16)
      .map(function (message) {
        return { role: message.role, content: message.content };
      });

    try {
      var res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: outbound, sessionId: state.sessionId, page: location.origin + location.pathname }),
      });
      var data = null;
      try {
        data = await res.json();
      } catch (parseErr) {
        data = null;
      }
      if (data && typeof data.reply === "string" && data.reply.trim()) {
        var imageUrl = data.image && typeof data.image.url === "string" ? data.image.url : "";
        pushMessage("assistant", data.reply.trim(), imageUrl);
      } else {
        pushMessage("assistant", FALLBACK);
      }
    } catch (err) {
      pushMessage("assistant", FALLBACK);
    }

    busy = false;
    send.disabled = false;
    input.disabled = false;
    render();
    if (open) input.focus();
  }

  launcher.addEventListener("click", function () {
    setOpen(!open);
  });
  closeBtn.addEventListener("click", function () {
    setOpen(false);
    launcher.focus();
  });
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    submitMessage();
  });
  input.addEventListener("keydown", function (event) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      submitMessage();
    }
  });
  document.addEventListener("keydown", function (event) {
    if (event.key === "Escape" && open) {
      setOpen(false);
      launcher.focus();
    }
  });

  root.appendChild(panel);
  root.appendChild(launcher);
  document.body.appendChild(root);
  render();
})();
