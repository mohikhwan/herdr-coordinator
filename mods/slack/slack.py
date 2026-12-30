#!/usr/bin/env python3
"""Reads Slack for the `slack` mod. It only reads: it can call the methods in READS and no others,
so it sends nothing, reacts to nothing and marks nothing as read.

The user token lives in the macOS Keychain and nowhere else. It never appears in arguments, output,
files or errors: `receive` takes it over a loopback socket, `security` gets it on standard input.
<app home>/slack/connection.json has the workspace and the account's name; limits.json has until when
Slack asked not to call a method. No message is ever written to disk.

All commands answer the mod in JSON:
  status, receive, test, disconnect
  overview [--turn N] [--hot D1,D2]   the DMs and the threads that concern the person
  badge    [--turn N] [--hot D1,D2]   only how many of them are unread or wait for an answer
  dms D1,D2                           these DMs, for a longer list
  thread CHANNEL TS, dm CHANNEL       the messages of one
"""
import argparse, hmac, html, json, os, re, secrets, socket, subprocess, sys, threading, time
import urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HOME = Path(__file__).resolve().parents[2]
CONNECTION = HOME / "slack" / "connection.json"
LIMITS = HOME / "slack" / "limits.json"
MANIFEST = Path(__file__).resolve().with_name("manifest.json")
SERVICE = "herdr-app-slack"
API = "https://slack.com/api/"
# Every method this program may call. None of them changes anything in Slack.
READS = frozenset({"auth.test", "users.conversations", "users.info", "conversations.info", "conversations.history",
                   "conversations.replies", "search.messages"})
TIMEOUT = 20
# How much one overview asks for. conversations.* allow about 50 a minute, users.info 100, search 20.
THREADS, PEOPLE, FOUND = 36, 60, 100
# DMs: how many of the newest one overview reads, and how many others are asked each time whether they hold something unread.
RECENT, OTHERS = 10, 6
PAGES = 5  # of the list of DMs, 200 each
DAYS = 14
AT_ONCE = 8  # requests side by side, per part
PATIENCE = 3  # seconds worth waiting for right here when Slack says to slow down


class Problem(Exception):
    def __init__(self, kind, message, retry=0):
        super().__init__(message)
        self.kind, self.retry = kind, retry


# --- the connection ---

def token_of(text):
    token = text.strip()
    if re.match(r"xox[cd]-", token):
        raise Problem("input", "Ini token sesi browser atau aplikasi Slack. Token itu tidak dipakai di sini; pakai User OAuth Token (xoxp-) dari app Anda sendiri.")
    if re.match(r"xoxb-|xapp-", token):
        raise Problem("input", "Ini token bot atau app. Yang diperlukan User OAuth Token, yang diawali xoxp-.")
    if token.startswith("xoxe"):
        raise Problem("input", "Token ini berganti tiap 12 jam karena token rotation menyala. Buat app dengan token rotation mati.")
    if not re.fullmatch(r"xoxp-[A-Za-z0-9-]{10,500}", token):
        raise Problem("input", "Token kosong atau tidak lengkap. User OAuth Token diawali xoxp-.")
    return token


def needed():
    return json.loads(MANIFEST.read_text())["oauth_config"]["scopes"]["user"]


def security(*args, stdin=None):
    try:
        return subprocess.run(["/usr/bin/security", *args], input=stdin, capture_output=True, text=True, timeout=60)
    except subprocess.TimeoutExpired:
        raise Problem("keychain", "Keychain tidak menjawab. Buka kunci Keychain, lalu coba lagi.")


def keychain_get(team):
    r = security("find-generic-password", "-s", SERVICE, "-a", team, "-w")
    if r.returncode == 44:
        raise Problem("disconnected", "Token tidak ada di Keychain. Isi koneksinya lagi.")
    if r.returncode:
        raise Problem("keychain", "Keychain menolak membaca token. Buka kunci Keychain, lalu coba lagi.")
    return r.stdout.rstrip("\n")


def keychain_set(team, token):
    # On standard input, and in hexadecimal so no character of it needs quoting.
    security("-i", stdin=f'add-generic-password -U -s "{SERVICE}" -a "{team}" -l "Herdr Slack ({team})" -X {token.encode().hex()}\n')
    try:
        same = hmac.compare_digest(keychain_get(team).encode(), token.encode())
    except Problem:
        same = False
    if not same:
        raise Problem("keychain", "Token tidak bisa disimpan di Keychain. Buka kunci Keychain, lalu coba lagi.")


def keychain_delete(team):
    r = security("delete-generic-password", "-s", SERVICE, "-a", team)
    if r.returncode not in (0, 44):
        raise Problem("keychain", "Keychain menolak menghapus token. Buka kunci Keychain, lalu coba lagi.")


def workspaces():
    """The connected workspaces. The screen makes one for now; the file and the Keychain take several."""
    try:
        found = json.loads(CONNECTION.read_text())["workspaces"]
        for w in found:
            if not re.fullmatch(r"[TE][A-Z0-9]+", w["team"]) or not web_of(w["url"]):
                raise ValueError
        return found
    except FileNotFoundError:
        return []
    except (OSError, ValueError, KeyError, TypeError, Problem):
        raise Problem("disconnected", "Data koneksi rusak. Isi koneksinya lagi.")


def teams_stored():
    """The accounts the Keychain may have a token under, also when the rest of the file is damaged."""
    try:
        return sorted(set(re.findall(r'"team":\s*"([TE][A-Z0-9]+)"', CONNECTION.read_text())))
    except OSError:
        return []


def write(path, data):
    path.parent.mkdir(mode=0o700, exist_ok=True)
    new = path.with_name(f"{path.name}.{os.getpid()}.new")
    with os.fdopen(os.open(new, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w") as f:
        json.dump(data, f, indent=2)
    os.replace(new, path)


def web_of(url):
    """The workspace's own address, which links are made of: nothing but https and slack.com."""
    m = re.fullmatch(r"(https://(?:[a-z0-9-]+\.)+slack\.com)/?", str(url or ""))
    if not m:
        raise Problem("other", "Slack menyebut alamat workspace yang tidak dikenal.")
    return m[1]


# --- requests ---

class NoRedirect(urllib.request.HTTPRedirectHandler):
    # urllib would carry the credentials along to wherever the answer points.
    def redirect_request(self, *a, **k):
        return None


OPENER = urllib.request.build_opener(NoRedirect)
AUTH = {"invalid_auth", "not_authed", "token_revoked", "token_expired", "account_inactive"}
CLOSED = {"access_denied", "accesslimited", "ekm_access_denied", "enterprise_is_restricted", "no_permission", "org_login_required",
          "restricted_action", "team_access_not_granted", "two_factor_setup_required", "not_allowed_token_type"}
GONE = {"thread_not_found", "channel_not_found", "message_not_found", "not_in_channel", "user_not_found", "user_not_visible"}


class Slack:
    def __init__(self, token, me="", web="", team=""):
        self._auth = f"Bearer {token}"
        self.me, self.web, self.team = me, web, team
        self.scopes = None
        self.down = None  # the first failure to reach Slack: the rest of this run doesn't try again
        self.lock = threading.Lock()
        self.until = {}
        try:
            self.until = {k: float(v) for k, v in json.loads(LIMITS.read_text()).items()}
        except (OSError, ValueError, AttributeError, TypeError):
            pass

    def limited(self, method, wait):
        """Remembers, for the next runs too, until when Slack doesn't want this method."""
        with self.lock:
            now = time.time()
            self.until = {k: v for k, v in {**self.until, method: now + wait}.items() if v > now}
            try:
                write(LIMITS, self.until)
            except OSError:
                pass

    def get(self, method, **query):
        if method not in READS:
            raise Problem("refused", "Program ini hanya boleh membaca Slack.")
        url = f"{API}{method}?{urllib.parse.urlencode({k: v for k, v in query.items() if v is not None})}"
        for attempt in range(3):
            left = self.until.get(method, 0) - time.time()
            if 0 < left <= PATIENCE:
                time.sleep(left)
            elif left > 0:
                raise Problem("rate", f"Slack membatasi jumlah permintaan. Coba lagi dalam {int(left) + 1} detik.", int(left) + 1)
            if self.down:
                raise self.down
            status, headers, body = self.http(url)
            if status == 429:
                after = headers.get("Retry-After") or ""
                self.limited(method, min(int(after), 86400) if after.isdigit() else 30)
                continue
            if status in (500, 502, 503, 504) and attempt < 1:
                time.sleep(1)
                continue
            break
        if status == 429:
            wait = max(1, int(self.until.get(method, 0) - time.time()) + 1)
            raise Problem("rate", f"Slack membatasi jumlah permintaan. Coba lagi dalam {wait} detik.", wait)
        if status >= 500:
            raise Problem("network", f"Slack sedang bermasalah (HTTP {status}). Coba lagi nanti.")
        try:
            d = json.loads(body)
            assert isinstance(d, dict)
        except (ValueError, AssertionError):
            raise Problem("other", f"Jawaban Slack tidak bisa dibaca (HTTP {status}).")
        scopes = headers.get("x-oauth-scopes")
        if scopes is not None:
            self.scopes = sorted(s.strip() for s in scopes.split(",") if s.strip())
        if d.get("ok"):
            return d
        said = re.sub(r"[^a-z0-9_]", "", str(d.get("error") or ""))[:60]
        if said in AUTH:
            raise Problem("auth", "Token salah, dicabut, atau kedaluwarsa.")
        if said == "missing_scope":
            raise Problem("scope", f"Scope token kurang: {re.sub(r'[^a-z:., ]', '', str(d.get('needed') or '?'))[:120]}.")
        if said in CLOSED:
            raise Problem("forbidden", f"Workspace ini tidak mengizinkannya ({said}). Tanyakan ke admin Slack Anda.")
        if said in GONE:
            raise Problem("gone", "Percakapan ini sudah tidak ada, atau Anda tidak lagi bisa melihatnya.")
        if said in ("ratelimited", "rate_limited"):
            self.limited(method, 30)
            raise Problem("rate", f"Slack membatasi jumlah permintaan. Coba lagi dalam {30} detik.", 30)
        raise Problem("other", f"Slack menolak permintaan ({said or status}).")

    def http(self, url):
        try:
            with OPENER.open(urllib.request.Request(url, headers={"Authorization": self._auth, "Accept": "application/json", "User-Agent": "herdr-slack"}), timeout=TIMEOUT) as r:
                return r.status, r.headers, r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers, e.read()
        except (urllib.error.URLError, OSError) as e:
            why = str(getattr(e, "reason", e))
            if "CERTIFICATE" in why.upper():
                self.down = Problem("network", "Sertifikat TLS Slack tidak bisa diverifikasi. Periksa jaringan atau proxy.")
            elif "timed out" in why:
                self.down = Problem("network", "Slack tidak menjawab dalam batas waktu. Periksa jaringan, lalu coba lagi.")
            else:
                self.down = Problem("network", "Tidak bisa menghubungi Slack. Periksa jaringan.")
            raise self.down


def client(team=None):
    found = workspaces()
    w = next((w for w in found if w["team"] == team), None) if team else (found or [None])[0]
    if not w:
        raise Problem("disconnected", "Belum terhubung ke Slack.")
    return Slack(keychain_get(w["team"]), w["me"], web_of(w["url"]), w["team"])


def prove(token):
    """Reads what the dashboard needs once, and says what the connection is."""
    slack = Slack(token)
    who = slack.get("auth.test")
    if who.get("bot_id"):
        raise Problem("input", "Ini token bot atau app. Yang diperlukan User OAuth Token, yang diawali xoxp-.")
    want = needed()
    if slack.scopes is not None:
        missing = [s for s in want if s not in slack.scopes]
        if missing:
            raise Problem("scope", f"Scope token kurang: {', '.join(missing)}. Tambahkan di User Token Scopes, lalu install ulang app-nya.")
    if not re.fullmatch(r"[TE][A-Z0-9]+", str(who.get("team_id"))) or not re.fullmatch(r"[UW][A-Z0-9]+", str(who.get("user_id"))):
        raise Problem("other", "Slack tidak menyebut workspace atau akun token ini.")
    slack.get("users.conversations", types="im,mpim", limit=1)
    slack.get("search.messages", query=f"<@{who['user_id']}>", count=1)
    return {"team": who["team_id"], "name": str(who.get("team") or ""), "url": web_of(who.get("url")), "me": who["user_id"], "user": str(who.get("user") or ""),
            "extra": [s for s in slack.scopes or [] if s not in want and s != "identify"]}


def connect(token):
    token = token_of(token)
    known = prove(token)
    old = teams_stored()
    keychain_set(known["team"], token)
    write(CONNECTION, {"workspaces": [{**known, "at": int(time.time() * 1000)}]})
    for team in old:
        if team != known["team"]:
            try:
                keychain_delete(team)
            except Problem:
                pass
    return public()


def public():
    found = workspaces()
    return {"connected": True, **found[0]} if found else {"connected": False}


def test(team=None):
    slack, found = client(team), workspaces()
    new = prove(slack._auth[7:])
    write(CONNECTION, {"workspaces": [{**new, "at": w.get("at")} if w["team"] == slack.team == new["team"] else w for w in found]})
    return public()


def disconnect():
    for team in teams_stored():
        keychain_delete(team)
    CONNECTION.unlink(missing_ok=True)
    LIMITS.unlink(missing_ok=True)
    return {"connected": False}


def receive():
    """Prints a loopback port and a one-time key, then waits there for one token.

    A mod can't write to a program's standard input, arguments show in `ps`, and a file would put
    the token on disk. The key goes only to the mod, through this program's output pipe.
    """
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(4)
    key = secrets.token_hex(32)
    # A fresh process rather than a fork: macOS's proxy lookup crashes in a forked one.
    child = subprocess.Popen([sys.executable, __file__, "serve", str(server.fileno())], pass_fds=[server.fileno()], start_new_session=True,
                             stdin=subprocess.PIPE, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    child.stdin.write(key.encode())
    child.stdin.close()
    print(json.dumps({"port": server.getsockname()[1], "key": key}))


def serve(fd):
    key = sys.stdin.read()
    server = socket.socket(fileno=fd)
    server.settimeout(1)
    until = time.time() + 20
    while time.time() < until:
        try:
            peer, _ = server.accept()
        except socket.timeout:
            continue
        with peer:
            peer.settimeout(5)
            try:
                data = b""
                while not data.endswith(b"\n") and len(data) < 16384:
                    more = peer.recv(4096)
                    if not more:
                        break
                    data += more
                asked = json.loads(data)
                if not hmac.compare_digest(str(asked["key"]).encode(), key.encode()):
                    continue
            except (OSError, ValueError, KeyError, TypeError):
                continue
            server.close()
            answer = attempt(lambda: connect(str(asked["token"])))
            try:
                peer.settimeout(5)
                peer.sendall(json.dumps(answer).encode())
            except OSError:
                pass
            return


# --- texts ---

EMOJI = dict(x.split("=") for x in """
smile=😄 smiley=😃 grinning=😀 grin=😁 laughing=😆 satisfied=😆 joy=😂 rofl=🤣 rolling_on_the_floor_laughing=🤣 sweat_smile=😅 blush=😊 innocent=😇 slightly_smiling_face=🙂
upside_down_face=🙃 wink=😉 relieved=😌 heart_eyes=😍 smiling_face_with_3_hearts=🥰 kissing_heart=😘 yum=😋 stuck_out_tongue=😛 stuck_out_tongue_winking_eye=😜 zany_face=🤪
sunglasses=😎 star-struck=🤩 partying_face=🥳 smirk=😏 unamused=😒 disappointed=😞 pensive=😔 worried=😟 confused=😕 slightly_frowning_face=🙁 persevere=😣 tired_face=😫 weary=😩
pleading_face=🥺 cry=😢 sob=😭 triumph=😤 angry=😠 rage=😡 exploding_head=🤯 flushed=😳 hot_face=🥵 cold_face=🥶 scream=😱 fearful=😨 cold_sweat=😰 sweat=😓 hugging_face=🤗
thinking_face=🤔 shushing_face=🤫 face_with_hand_over_mouth=🤭 face_with_rolling_eyes=🙄 neutral_face=😐 expressionless=😑 no_mouth=😶 grimacing=😬 hushed=😯 open_mouth=😮 astonished=😲
yawning_face=🥱 sleeping=😴 sleepy=😪 mask=😷 nerd_face=🤓 face_with_monocle=🧐 saluting_face=🫡 melting_face=🫠 skull=💀 ghost=👻 robot_face=🤖 hankey=💩 poop=💩
clown_face=🤡 see_no_evil=🙈 hear_no_evil=🙉 speak_no_evil=🙊 +1=👍 thumbsup=👍 -1=👎 thumbsdown=👎 ok_hand=👌 clap=👏 raised_hands=🙌 pray=🙏 handshake=🤝 wave=👋 raised_hand=✋
hand=✋ muscle=💪 point_up=☝️ point_right=👉 point_left=👈 point_down=👇 crossed_fingers=🤞 v=✌️ facepunch=👊 punch=👊 fist=✊ call_me_hand=🤙 eyes=👀 brain=🧠 writing_hand=✍️
facepalm=🤦 face_palm=🤦 shrug=🤷 bow=🙇 man-bowing=🙇‍♂️ woman-bowing=🙇‍♀️ man-shrugging=🤷‍♂️ woman-shrugging=🤷‍♀️ man-facepalming=🤦‍♂️ woman-facepalming=🤦‍♀️ heart=❤️ orange_heart=🧡
yellow_heart=💛 green_heart=💚 blue_heart=💙 purple_heart=💜 black_heart=🖤 white_heart=🤍 broken_heart=💔 two_hearts=💕 sparkling_heart=💖 100=💯 fire=🔥 star=⭐ star2=🌟 sparkles=✨
boom=💥 zap=⚡ tada=🎉 confetti_ball=🎊 balloon=🎈 gift=🎁 trophy=🏆 medal=🏅 rocket=🚀 airplane=✈️ car=🚗 house=🏠 office=🏢 palm_tree=🌴 sunny=☀️ cloud=☁️ rain_cloud=🌧️ umbrella=☔
snowflake=❄️ rainbow=🌈 coffee=☕ tea=🍵 beer=🍺 beers=🍻 pizza=🍕 cake=🍰 birthday=🎂 cookie=🍪 white_check_mark=✅ heavy_check_mark=✔️ ballot_box_with_check=☑️ x=❌ negative_squared_cross_mark=❎
heavy_plus_sign=➕ heavy_minus_sign=➖ warning=⚠️ rotating_light=🚨 no_entry=⛔ no_entry_sign=🚫 octagonal_sign=🛑 question=❓ exclamation=❗ heavy_exclamation_mark=❗ bangbang=‼️ information_source=ℹ️
bulb=💡 bell=🔔 no_bell=🔕 loudspeaker=📢 mega=📣 speech_balloon=💬 thought_balloon=💭 email=📧 envelope=✉️ incoming_envelope=📨 inbox_tray=📥 outbox_tray=📤 package=📦 phone=☎️ iphone=📱
computer=💻 desktop_computer=🖥️ keyboard=⌨️ printer=🖨️ camera=📷 movie_camera=🎥 mag=🔍 lock=🔒 unlock=🔓 key=🔑 link=🔗 paperclip=📎 pushpin=📌 round_pushpin=📍 memo=📝 pencil=📝 pencil2=✏️
clipboard=📋 calendar=📆 date=📅 spiral_calendar_pad=🗓️ file_folder=📁 open_file_folder=📂 page_facing_up=📄 books=📚 book=📖 bookmark=🔖 newspaper=📰 chart_with_upwards_trend=📈
chart_with_downwards_trend=📉 bar_chart=📊 moneybag=💰 dollar=💵 credit_card=💳 hammer=🔨 wrench=🔧 hammer_and_wrench=🛠️ gear=⚙️ bug=🐛 construction=🚧 test_tube=🧪 hourglass=⌛
hourglass_flowing_sand=⏳ alarm_clock=⏰ stopwatch=⏱️ watch=⌚ recycle=♻️ arrows_counterclockwise=🔄 arrow_right=➡️ arrow_left=⬅️ arrow_up=⬆️ arrow_down=⬇️ leftwards_arrow_with_hook=↩️ new=🆕 soon=🔜
red_circle=🔴 large_orange_circle=🟠 large_yellow_circle=🟡 large_green_circle=🟢 large_blue_circle=🔵 white_circle=⚪ black_circle=⚫ one=1️⃣ two=2️⃣ three=3️⃣ four=4️⃣ five=5️⃣ checkered_flag=🏁 triangular_flag_on_post=🚩
dog=🐶 cat=🐱 panda_face=🐼 unicorn_face=🦄 turtle=🐢 snail=🐌 tiger=🐯 monkey=🐒 seedling=🌱 herb=🌿 four_leaf_clover=🍀 rose=🌹 sunflower=🌻 earth_asia=🌏 crescent_moon=🌙 mosque=🕌 dancer=💃 runner=🏃 running=🏃 ninja=🥷
""".split())
TONES = {"2": "🏻", "3": "🏼", "4": "🏽", "5": "🏾", "6": "🏿"}
PERSON = r"[UW][A-Z0-9]{2,}"


def names_me(slack, text):
    return slack.me in ids_in(text)


def ids_in(text):
    return re.findall(rf"<@({PERSON})", str(text or ""))


def plain(text, names, full=False):
    """Slack's markup as a person reads it: names, channels, links and emoji."""
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f-\x9f]", " ", str(text or ""))[:12000]

    def tag(m):
        body, _, shown = m[1].partition("|")
        if body[:1] == "@":
            return "@" + (names.get(body[1:]) or shown or body[1:])
        if body[:1] == "#":
            return "#" + (shown or names.get(body[1:]) or "channel")
        if body[:1] == "!":
            if body.startswith("!subteam"):
                return "@" + (shown.lstrip("@") or "group")
            return shown or "@" + body[1:].partition("^")[0]
        body = re.sub(r"^mailto:", "", body)
        return f"{shown} ({body})" if shown and full and shown not in body else shown or body
    text = html.unescape(re.sub(r"<([^<>\n]+)>", tag, text))
    text = re.sub(r":([a-z0-9_+-]+):(?::skin-tone-([2-6]):)?", lambda m: EMOJI[m[1]] + TONES.get(m[2], "") if m[1] in EMOJI else m[0], text)
    return text.strip()


def body_of(m):
    """What a message says; an app's may have it only in an attachment."""
    if m.get("text"):
        return str(m["text"])
    for a in m.get("attachments") or []:
        text = a.get("text") or a.get("pretext") or a.get("title") or a.get("fallback")
        if text:
            return str(text)
    return ""


def files_of(m):
    return [" ".join(str(f.get("title") or f.get("name") or "file").split())[:120] for f in (m.get("files") or [])[:10] if isinstance(f, dict)]


def brief(m, names):
    text = " ".join(plain(body_of(m), names).split())
    if not text:
        text = " ".join(f"📎 {f}" for f in files_of(m))
    return text[:200] + "…" if len(text) > 200 else text


def ms(ts):
    try:
        return int(float(ts) * 1000)
    except (TypeError, ValueError):
        return 0


def when(m):
    return float(m.get("ts") or 0)


def author(m):
    return str(m.get("user") or m.get("bot_id") or "")


def calls(m):
    """A message's own name for who wrote it, for apps, which users.info doesn't know."""
    return str((m.get("bot_profile") or {}).get("name") or m.get("username") or "")


def people(slack, ids, known=None):
    """{id: name}. A name that can't be read is left out: the text then has what Slack wrote there."""
    names, ids = dict(known or {}), [i for i in dict.fromkeys(ids) if re.fullmatch(PERSON, i) and i not in (known or {})][:PEOPLE]

    def one(id):
        try:
            u = slack.get("users.info", user=id).get("user") or {}
        except Problem as e:
            if e.kind == "auth":
                raise
            return id, "", e
        p = u.get("profile") or {}
        return id, " ".join(str(p.get("display_name") or p.get("real_name") or u.get("real_name") or u.get("name") or "").split())[:80], None
    trouble = None
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for id, name, e in pool.map(one, ids):
            trouble = trouble or (e if e and e.kind != "gone" else None)
            if name:
                names[id] = name
    return names, trouble


def link(slack, channel, ts, root=None):
    """A message's permalink, as chat.getPermalink's documentation writes it."""
    return f"{slack.web}/archives/{channel}/p{str(ts).replace('.', '')}" + (f"?thread_ts={root}&cid={channel}" if root else "")


# --- the overview ---

def parted(jobs):
    """Runs [(part, work)] side by side: {part: answer} and {part: Problem}. A wrong token ends it all."""
    done, failed = {}, {}
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for part, f in [(part, pool.submit(work)) for part, work in jobs]:
            try:
                done[part] = f.result()
            except Problem as e:
                if e.kind in ("auth", "refused"):
                    raise
                failed[part] = e
    return done, failed


def find(slack, query, days=DAYS):
    """The newest matches. The only place that searches: Slack calls search.messages a legacy method."""
    after = " after:" + time.strftime("%Y-%m-%d", time.localtime(time.time() - (days + 1) * 86400)) if days else ""
    d = slack.get("search.messages", query=query + after, sort="timestamp", sort_dir="desc", count=FOUND)
    return [m for m in (d.get("messages") or {}).get("matches") or [] if re.fullmatch(r"[CDG][A-Z0-9]+", str((m.get("channel") or {}).get("id"))) and re.fullmatch(r"\d+\.\d+", str(m.get("ts")))]


def direct(m):
    return m["channel"]["id"].startswith("D") or bool(m["channel"].get("is_im"))


def root_in(m):
    """The thread a match is in, by its permalink; None when the link doesn't name one."""
    r = re.search(r"[?&]thread_ts=(\d+\.\d+)", html.unescape(str(m.get("permalink") or "")))
    return r[1] if r else None


def all_dms(slack):
    """Every DM the person has, and whether there are more than this reads."""
    rows, cursor = [], None
    for _ in range(PAGES):
        d = slack.get("users.conversations", types="im,mpim", exclude_archived="true", limit=200, cursor=cursor)
        rows += [c for c in d.get("channels") or [] if not c.get("is_user_deleted")]
        cursor = (d.get("response_metadata") or {}).get("next_cursor")
        if not cursor:
            break
    return rows, bool(cursor)


def ranked(rows, busy):
    """The DMs, newest first as far as Slack tells without asking about each: by the search, then by its own list."""
    by = {c["id"]: c for c in rows}
    rest = sorted(rows, key=lambda c: (-(c.get("updated") or 0), -(c.get("priority") or 0), -(c.get("created") or 0), c["id"]))
    return [by[i] for i in dict.fromkeys([*busy, *(c["id"] for c in rest)]) if i in by]


def some(rows, hot, turn):
    """The DMs this run looks at. Slack has no list of the newest or the unread ones: the newest come first
    in `rows` (see `ranked`), the unread are known by the last run (`hot`), and a few others take turns, `turn` after `turn`, so an
    old DM with something unread is found too."""
    by = {c["id"]: c for c in rows}
    lead = [by[i] for i in dict.fromkeys(hot) if i in by][:24]
    lead += [c for c in rows[:RECENT] if c not in lead]
    rest = [c for c in rows if c not in lead]
    at = turn * OTHERS % len(rest) if len(rest) > OTHERS else 0
    return lead + (rest[at:] + rest[:at])[:OTHERS]


def look(slack, c):
    """A DM's newest message and how many are unread (None: Slack doesn't say)."""
    info = slack.get("conversations.info", channel=c["id"]).get("channel") or {}
    latest, read, unread = info.get("latest"), info.get("last_read"), info.get("unread_count_display")
    if not isinstance(latest, dict) or not latest.get("ts") or (unread is None and read):
        got = slack.get("conversations.history", channel=c["id"], limit=15).get("messages") or []
        latest = got[0] if got else None
        if unread is None and read:
            unread = sum(1 for m in got if when(m) > float(read) and author(m) != slack.me)
    return {"id": c["id"], "group": bool(info.get("is_mpim") or c.get("is_mpim")), "with": str(info.get("user") or c.get("user") or ""),
            "handles": str(info.get("name") or c.get("name") or ""), "latest": latest, "unread": unread if isinstance(unread, int) else None}


def dms_of(slack, chosen):
    """What `look` says of each, the first trouble, and the ids of those with nothing to show."""
    out, trouble, empty = [], None, []

    def one(c):
        try:
            return look(slack, c), None
        except Problem as e:
            if e.kind in ("auth", "refused"):
                raise
            return None, e
    with ThreadPoolExecutor(AT_ONCE) as pool:
        for c, (row, e) in zip(chosen, pool.map(one, chosen)):
            if row and row["latest"]:
                out.append(row)
            elif row or e.kind == "gone":
                empty.append(c["id"])
            else:
                trouble = trouble or e
    return out, trouble, empty


def threads_of(slack, found):
    """The threads behind the matches, each once, with every reason it is here."""
    want = {}
    # A match can come without its thread, while the same message in another search has it.
    known = {(m["channel"]["id"], m["ts"]): root_in(m) for part in ("mention", "replied", "wrote") for m in found.get(part, []) if root_in(m)}
    root_of = lambda m: known.get((m["channel"]["id"], m["ts"]))

    def put(m, root, sure):
        c, key = m["channel"], (m["channel"]["id"], root or m["ts"])
        t = want.setdefault(key, {"channel": c, "ts": key[1], "at": 0, "sure": False, "mention": None, "match": m})
        t["at"] = max(t["at"], when(m))
        t["sure"] = t["sure"] or sure
        return t
    for m in found.get("mention", []):
        root = root_of(m)
        # Being named in a DM itself is what the DM list is for; a thread there still counts.
        if not names_me(slack, m.get("text")) or m.get("user") == slack.me or (direct(m) and not root):
            continue
        t = put(m, root, True)
        if not t["mention"] or when(m) > when(t["mention"]):
            t["mention"] = m
    for m in found.get("replied", []):
        put(m, root_of(m), True)
    for m in found.get("wrote", []):
        # Whether anyone answered these isn't said in the match: they are looked at last.
        if root_of(m) or not direct(m):
            put(m, root_of(m), bool(root_of(m)))
    order = sorted(want.values(), key=lambda t: (not t["sure"], -t["at"]))
    trouble = None

    def one(t):
        try:
            return whole(slack, t["channel"]["id"], t["ts"]), None
        except Problem as e:
            if e.kind in ("auth", "refused"):
                raise
            return None, e
    rows, seen = [], set()
    # Fewer side by side: these are the calls Slack limits first, and a 429 should stop the rest.
    with ThreadPoolExecutor(4) as pool:
        for t, (got, e) in zip(order, pool.map(one, order[:THREADS])):
            if e and e.kind != "gone":
                trouble = trouble or e
            if not got and (not e or e.kind == "gone" or not t["mention"]):
                continue
            row = judge(slack, t, got)
            if row and (row["channel"], row["root"]["ts"]) not in seen:
                seen.add((row["channel"], row["root"]["ts"]))
                rows.append(row)
    return rows, max(0, len([t for t in order[THREADS:] if t["sure"]])), trouble


def whole(slack, channel, ts):
    """The messages of a thread, the root first."""
    d = slack.get("conversations.replies", channel=channel, ts=ts, limit=1000)
    got = [m for m in d.get("messages") or [] if m.get("ts")]
    root = next((m.get("thread_ts") for m in got if m.get("thread_ts")), None)
    if root and all(m["ts"] != root for m in got):  # `ts` was a reply's
        d = slack.get("conversations.replies", channel=channel, ts=root, limit=1000)
        got = [m for m in d.get("messages") or [] if m.get("ts")]
    got.sort(key=when)
    newest = got and got[0].get("latest_reply")
    if d.get("has_more") and newest and all(m["ts"] != newest for m in got):
        more = slack.get("conversations.replies", channel=channel, ts=got[0]["ts"], oldest=newest, inclusive="true", limit=15)
        known = {m["ts"] for m in got}
        got += sorted((m for m in more.get("messages") or [] if m.get("ts") and m["ts"] not in known), key=when)
    return got


def judge(slack, t, got):
    """Why a thread is shown and whether it waits for the person. `got` is None when only the match is known."""
    if not got:
        m = t["mention"]
        return {"channel": t["channel"]["id"], "of": t["channel"], "root": {"ts": t["ts"]}, "last": m, "replies": None, "in": ["mention"], "need": None, "unread": None}
    me, root, replies = slack.me, got[0], got[1:]
    mine = [m for m in got if author(m) == me]
    named = [m for m in got if author(m) != me and names_me(slack, body_of(m))]
    last, why = got[-1], []
    if named:
        why.append("mention")
    if any(author(m) == me for m in replies):
        why.append("followed")
    if author(root) == me and replies and author(last) != me:
        why.append("mine")
    if not why:
        return None
    need = "mine" in why or bool(named and (not mine or when(named[-1]) > when(mine[-1])))
    unread = None
    if root.get("subscribed") and root.get("last_read"):
        unread = any(when(m) > float(root["last_read"]) and author(m) != me for m in replies)
    count = root.get("reply_count")
    return {"channel": t["channel"]["id"], "of": t["channel"], "root": root, "last": last, "replies": count if isinstance(count, int) else len(replies), "in": why, "need": need, "unread": unread}


def overview(team=None, turn=0, hot=(), badge=False):
    slack = client(team)
    me = f"<@{slack.me}>"
    got, failed = parted([("dms", lambda: all_dms(slack)), ("mention", lambda: find(slack, me)),
                          ("replied", lambda: find(slack, f"from:{me} is:thread")), ("wrote", lambda: find(slack, f"from:{me}")),
                          ("newest", lambda: find(slack, "to:me", None))])
    # Without this search the DMs come in the order of their list: less exact, nothing missing.
    failed.pop("newest", None)
    busy = [m["channel"]["id"] for m in sorted((m for part in ("newest", "wrote") for m in got.get(part, []) if direct(m) or m["channel"].get("is_mpim")), key=when, reverse=True)]
    listed, capped = got.get("dms", ([], False))
    listed = ranked(listed, busy)
    chosen = some(listed, hot, turn)
    with ThreadPoolExecutor(2) as pool:
        jobs = pool.submit(dms_of, slack, chosen), pool.submit(threads_of, slack, got)
        (dms, bad, empty), (threads, left, worse) = [job.result() for job in jobs]
    if bad:
        failed["dms"] = bad
    if worse:
        failed["threads"] = worse
    if slack.down and not dms and not threads:
        raise slack.down
    waiting = [d["id"] for d in dms if d["unread"]]
    count = len(waiting) + sum(1 for t in threads if t["need"] or t["unread"])
    retry = max([e.retry for e in failed.values()] or [0])
    if badge:
        return {"count": count, "hot": waiting, "partial": bool(failed), "retry": retry}
    # `lead`: every unread one, and the newest few. One that was unread the last time is told of too, now that it is read.
    dms = sorted(dms, key=lambda d: when(d["latest"]), reverse=True)
    for i, d in enumerate(dms):
        d["lead"] = bool(d["unread"] or i < RECENT)
    dms = [d for d in dms if d["lead"] or d["id"] in hot]
    # Names of whoever is on screen first, then of whoever the texts name.
    first = [d["with"] for d in dms] + [author(m) for m in [d["latest"] for d in dms] + [x for t in threads for x in (t["last"], t["root"])]]
    first += [str(t["of"].get("name") or "") for t in threads if t["channel"].startswith("D")]
    texts = [d["latest"] for d in dms] + [x for t in threads for x in (t["last"], t["root"])]
    names, bad = people(slack, [*first, *(i for m in texts for i in ids_in(body_of(m)))])
    if bad:
        failed["names"] = bad
    for t in threads:
        if not t["channel"].startswith("D") and t["of"].get("name"):
            names.setdefault(t["channel"], str(t["of"]["name"]))
    who = teller(names)
    rows = [dm_row(slack, d, names) for d in dms]
    for t in threads:
        m, root, c = t["last"], t["root"], t["of"]
        kind = "dm" if t["channel"].startswith("D") else "group" if c.get("is_mpim") else "private" if c.get("is_private") else "channel"
        name = {"dm": lambda: names.get(str(c.get("name"))) or str(c.get("name") or "?"), "group": lambda: group_name(slack, str(c.get("name") or ""))}.get(kind, lambda: "#" + str(c.get("name") or "?"))()
        rows.append({"id": f"{t['channel']}:{root['ts']}", "kind": "thread", "place": kind, "channel": t["channel"], "ts": root["ts"], "in": t["in"], "name": name, "who": who(m), "mine": author(m) == slack.me,
                     "text": brief(m, names), "root": brief(root, names) if root.get("ts") != m.get("ts") and author(root) else "", "starter": who(root) if author(root) else "",
                     "at": ms(m["ts"]), "replies": t["replies"], "unread": t["unread"], "need": t["need"], "url": link(slack, t["channel"], root["ts"], root["ts"])})
    return {"at": int(time.time() * 1000), "rows": rows, "count": count, "left": left, "days": DAYS, "retry": retry,
            "dms": {"ids": [c["id"] for c in listed], "capped": capped, "empty": empty} if "dms" in got else None,
            "failed": [{"part": part, "text": str(e), "kind": e.kind} for part, e in failed.items()]}


def teller(names):
    return lambda m: names.get(author(m)) or calls(m) or author(m) or "?"


def dm_row(slack, d, names):
    m = d["latest"]
    name = group_name(slack, d["handles"]) if d["group"] else names.get(d["with"]) or d["with"] or "?"
    return {"id": d["id"], "kind": "group" if d["group"] else "dm", "channel": d["id"], "ts": None, "in": ["dm"], "name": name, "who": teller(names)(m), "mine": author(m) == slack.me,
            "text": brief(m, names), "root": "", "at": ms(m["ts"]), "replies": None, "unread": d["unread"], "need": False, "lead": bool(d.get("lead")), "url": link(slack, d["id"], m["ts"])}


def dms(team, ids):
    """Some DMs, for a longer list. What could be read is given also when Slack stops halfway."""
    slack = client(team)
    got, bad, empty = dms_of(slack, [{"id": i} for i in dict.fromkeys(ids)])
    names, worse = people(slack, [*(d["with"] for d in got), *(author(d["latest"]) for d in got), *(i for d in got for i in ids_in(body_of(d["latest"])))])
    return {"at": int(time.time() * 1000), "rows": [dm_row(slack, d, names) for d in got], "empty": empty,
            "failed": {"text": str(bad), "kind": bad.kind} if bad else None, "note": str(worse) if worse else ""}


def group_name(slack, name):
    """"mpdm-ana--budi--me-1" as "ana, budi"."""
    m = re.fullmatch(r"mpdm-(.+)-\d+", name)
    own = next((w.get("user") for w in workspaces() if w["team"] == slack.team), "")
    return ", ".join(n for n in m[1].split("--") if n != own) if m else name or "?"


# --- one conversation ---

LONG = 6000  # characters of one message


def messages(slack, got, channel, root=None):
    texts = {}
    ids = [author(m) for m in got]
    names, bad = people(slack, [*reversed(ids), *(i for m in reversed(got) for i in ids_in(body_of(m)))])
    for m in got:
        texts[m["ts"]] = plain(body_of(m), names, True)
    out = [{"id": m["ts"], "url": link(slack, channel, m["ts"], root), "cut": len(texts[m["ts"]]) > LONG or len(body_of(m)) > 12000, "who": names.get(author(m)) or calls(m) or author(m) or "?", "mine": author(m) == slack.me, "at": ms(m["ts"]), "edited": bool(m.get("edited")),
            "text": texts[m["ts"]][:LONG], "files": files_of(m), "replies": m.get("reply_count") if isinstance(m.get("reply_count"), int) else 0} for m in got]
    return out, bad


def thread(team, channel, ts):
    slack = client(team)
    got = whole(slack, channel, ts)
    part = got[:1] + got[1:][-80:]
    rows, bad = messages(slack, part, channel, got[0]["ts"] if got else ts)
    count = got[0].get("reply_count") if got else 0
    return {"messages": rows, "skipped": max(0, (count if isinstance(count, int) else len(got) - 1) - (len(part) - 1)), "note": str(bad) if bad else ""}


def dm(team, channel):
    slack = client(team)
    d = slack.get("conversations.history", channel=channel, limit=30)
    rows, bad = messages(slack, sorted((m for m in d.get("messages") or [] if m.get("ts")), key=when), channel)
    return {"messages": rows, "older": bool(d.get("has_more")), "skipped": 0, "note": str(bad) if bad else ""}


# --- commands ---

def attempt(work):
    try:
        return work()
    except Problem as e:
        return {"error": str(e), "kind": e.kind, "retry": e.retry}
    except Exception as e:  # the kind of a surprise, never its details: they could hold anything
        return {"error": f"Kesalahan tak terduga saat membaca Slack ({type(e).__name__}).", "kind": "other"}


def shaped(pattern, says):
    def check(text):
        if not re.fullmatch(pattern, text):
            raise argparse.ArgumentTypeError(says)
        return text
    return check


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--team", type=shaped(r"[TE][A-Z0-9]+", "a workspace looks like T0123ABCD"))
    s = p.add_subparsers(dest="do", required=True)
    for name in ("status", "receive", "test", "disconnect"):
        s.add_parser(name)
    s.add_parser("serve").add_argument("fd", type=int)
    for name in ("overview", "badge"):
        q = s.add_parser(name)
        q.add_argument("--turn", type=int, default=0)
        q.add_argument("--hot", type=shaped(r"([DGC][A-Z0-9]+(,[DGC][A-Z0-9]+)*)?", "a list looks like D01,D02"), default="")
    s.add_parser("dms").add_argument("ids", type=shaped(r"[DGC][A-Z0-9]+(,[DGC][A-Z0-9]+){0,15}", "a list looks like D01,D02, 16 at most"))
    channel = shaped(r"[CDG][A-Z0-9]+", "a conversation looks like C0123ABCD")
    q = s.add_parser("thread")
    q.add_argument("channel", type=channel)
    q.add_argument("ts", type=shaped(r"\d+\.\d+", "a message looks like 1700000000.000100"))
    s.add_parser("dm").add_argument("channel", type=channel)
    a = p.parse_args()
    if a.do == "receive":
        return receive()
    if a.do == "serve":
        return serve(a.fd)
    hot = [x for x in getattr(a, "hot", "").split(",") if x]
    r = attempt({
        "status": public, "test": lambda: test(a.team), "disconnect": disconnect,
        "overview": lambda: overview(a.team, max(0, a.turn), hot), "badge": lambda: overview(a.team, max(0, a.turn), hot, True),
        "dms": lambda: dms(a.team, a.ids.split(",")), "thread": lambda: thread(a.team, a.channel, a.ts), "dm": lambda: dm(a.team, a.channel),
    }[a.do])
    print(json.dumps(r))
    return 1 if r.get("error") else 0


if __name__ == "__main__":
    sys.exit(main())
