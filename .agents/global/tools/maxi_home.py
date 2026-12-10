"""Is Maxi at home? Prints only HOME | AWAY | UNKNOWN (Maxi D128, 8 Dec 2026).

Evidence, never stored or printed as an address:
- Watched Tailscale devices (maxi_home.json "devices"): a fresh `tailscale ping` path straight to the home LAN
  (or to the PC's own public endpoint = hairpin) means HOME; a direct path to some other public address means AWAY;
  relay-only (DERP) or offline gives no evidence.
- PC input (GetLastInputInfo): input that falls inside a Sunshine/Moonlight streaming session is REMOTE (Maxi
  streaming in from elsewhere) and never counts; LOCAL input after the last AWAY observation means he came back.
Only {state, ts} is cached (C:/Users/maximilian/.codex/state/maxi_home.json) for "last known" when devices are offline.

  maxi_home.py                     HOME | AWAY | UNKNOWN [(last known, N min ago)]; exit 0 / 1 / 2
  maxi_home.py gate [--away-min 20] [--strict]
                                   GO | WAIT <reason>; exit 0 / 1. AWAY -> GO regardless of input (unless --strict);
                                   HOME/UNKNOWN (or --strict) -> GO iff no LOCAL input in the last --away-min minutes.
  maxi_home.py --explain           adds one line per device: home / away / relay / offline / missing (no addresses)
"""
import ctypes, ipaddress, json, os, re, subprocess, sys, time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _state  # noqa: E402

HERE = os.path.dirname(os.path.abspath(__file__))
CFG = json.load(open(os.path.join(HERE, 'maxi_home.json'), encoding='utf-8'))
EXIT = {'HOME': 0, 'AWAY': 1, 'UNKNOWN': 2}


def cache_path():
    return os.path.join(_state.STATE_DIR, 'maxi_home.json')


def _run(args, timeout):
    """Run a hidden console program; returns stdout or None. Never surfaces its output (may hold addresses)."""
    try:
        r = subprocess.run(args, capture_output=True, text=True, timeout=timeout,
                           creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        return r.stdout if r.returncode == 0 else None
    except (OSError, subprocess.SubprocessError):
        return None


def idle_s():
    class LII(ctypes.Structure):
        _fields_ = [('cbSize', ctypes.c_uint), ('dwTime', ctypes.c_uint)]
    info = LII(ctypes.sizeof(LII), 0)
    ctypes.windll.user32.GetLastInputInfo(ctypes.byref(info))
    return ((ctypes.windll.kernel32.GetTickCount() - info.dwTime) & 0xFFFFFFFF) / 1000.0


def own_networks():
    """Subnets of the PC's own interfaces (IPv4 + IPv6), loopback, link-local and Tailscale ranges excluded.
    psutil on Windows gives no IPv6 netmask: IPv6 then counts as the standard /64 (SLAAC), else an iPad at home
    on IPv6 would look AWAY."""
    import psutil
    nets = []
    for addrs in psutil.net_if_addrs().values():
        for a in addrs:
            if a.family not in (2, 23) or (not a.netmask and a.family != 23):
                continue
            try:
                ip = ipaddress.ip_address(a.address.split('%')[0])
                if ip.is_link_local:
                    continue
                n = ipaddress.ip_network('%s/%s' % (ip, a.netmask if a.family == 2 else 64), strict=False)
            except ValueError:
                continue
            if not n.network_address.is_loopback and n.prefixlen > 0 and not _in_ts(n.network_address):
                nets.append(n)
    return nets


TS_RANGES = [ipaddress.ip_network('100.64.0.0/10'), ipaddress.ip_network('fd7a:115c:a1e0::/48')]


def _in_ts(ip):
    return any(ip.version == r.version and ip in r for r in TS_RANGES)


def _host(endpoint):
    e = endpoint.strip()
    if e.startswith('['):
        e = e[1:e.index(']')]
    elif e.count(':') == 1:
        e = e.rsplit(':', 1)[0]
    return ipaddress.ip_address(e.split('%')[0])


def classify(endpoint, nets, own_public):
    """'home' | 'away' | None for one direct peer endpoint."""
    try:
        ip = _host(endpoint)
    except (ValueError, IndexError):
        return None
    if ip in own_public:
        return 'home'  # hairpin through the home router
    if any(ip.version == n.version and ip in n for n in nets):
        return 'home'
    if ip.is_global:
        return 'away'
    return None  # private but not ours: unclear, no evidence


def device_evidence(status):
    """{device name: 'home'|'away'|'relay'|'offline'|'missing'} from tailscale status + a fresh ping."""
    out = {}
    if status is None:
        return {d['name']: 'missing' for d in CFG['devices']}
    nets = own_networks()
    own_public = set()
    for a in (status.get('Self') or {}).get('Addrs') or []:
        try:
            ip = _host(a)
            if ip.is_global:
                own_public.add(ip)
        except (ValueError, IndexError):
            pass
    peers = list((status.get('Peer') or {}).values())
    for d in CFG['devices']:
        p = next((p for p in peers if d.get('os', p.get('OS')) == p.get('OS') and d['name'] in (
            (p.get('DNSName') or '').split('.')[0], p.get('HostName'))), None)
        if p is None:
            out[d['name']] = 'missing'
            continue
        if not p.get('Online'):
            out[d['name']] = 'offline'
            continue
        ips = p.get('TailscaleIPs') or []
        txt = _run([CFG['tailscale_exe'], 'ping', '-c', '2', '--timeout', '%ds' % CFG['ping_timeout_s'], ips[0]],
                   CFG['ping_timeout_s'] * 3 + 5) if ips else None
        m = re.findall(r'\bvia (\S+) in ', txt or '')
        ep = m[-1] if m else (p.get('CurAddr') if p.get('Active') else '')
        if not ep or ep.startswith('DERP'):
            out[d['name']] = 'relay' if (m or p.get('Relay')) else 'offline'
            continue
        out[d['name']] = classify(ep, nets, own_public) or 'relay'
    return out


def tailscale_status():
    txt = _run([CFG['tailscale_exe'], 'status', '--json'], 15)
    try:
        return json.loads(txt) if txt else None
    except ValueError:
        return None


def stream_sessions():
    """[(start_epoch, end_epoch_or_None)] from the Sunshine log tail."""
    try:
        with open(CFG['sunshine_log'], 'rb') as f:
            f.seek(0, 2)
            f.seek(max(0, f.tell() - CFG['sunshine_tail_bytes']))
            text = f.read().decode('utf-8', 'ignore')
    except OSError:
        return []
    sessions, start = [], None
    for m in re.finditer(r'^\[(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d)\.\d+\]: \w+: (.*)$', text, re.M):
        t = datetime.strptime(m.group(1), '%Y-%m-%d %H:%M:%S').timestamp()
        msg = m.group(2)
        if 'New streaming session started' in msg or 'CLIENT CONNECTED' in msg:
            start = t if start is None else start
        elif 'CLIENT DISCONNECTED' in msg or msg.startswith('Sunshine version'):
            if start is not None:
                sessions.append((start, t))
            start = None
    if start is not None:  # still streaming; a stale open session (crash, no disconnect line) is capped
        sessions.append((start, None if time.time() - start <= CFG['stream_max_h'] * 3600 else start + CFG['stream_max_h'] * 3600))
    return sessions


def last_local_input(now):
    """Epoch of the last input if it was LOCAL, None if the last input came through a remote stream."""
    t = now - idle_s()
    g = CFG['remote_grace_s']
    for s, e in stream_sessions():
        if s - 2 <= t and (e is None or t <= e + g):
            return None
    return t


def presence(now=None, explain=False):
    """(state, age_min or None when fresh, last_local_input_epoch or None, evidence dict)."""
    now = now or time.time()
    ev = device_evidence(tailscale_status())
    local = last_local_input(now)
    path = cache_path()
    with _state.Lock(path):
        c = _state.load(path, {})
        fresh = 'AWAY' if 'away' in ev.values() else 'HOME' if 'home' in ev.values() else None
        if fresh:
            _state.save(path, {'state': fresh, 'ts': now})
            return fresh, None, local, ev
        st, ts = c.get('state'), c.get('ts') or 0
        if st == 'AWAY' and local is not None and local > ts:
            _state.save(path, {'state': 'HOME', 'ts': local})  # local input after he was seen away: he is back
            return 'HOME', (now - local) / 60, local, ev
        if st in ('AWAY', 'HOME') and now - ts <= CFG['away_max_age_h'] * 3600:
            return st, (now - ts) / 60, local, ev
    return 'UNKNOWN', None, local, ev


def gate(away_min, strict, now=None):
    now = now or time.time()
    st, age, local, _ = presence(now)
    if st == 'AWAY' and not strict:
        return 'GO', 'Maxi away' + ('' if age is None else ' (last known %d min ago)' % age)
    if local is None or now - local >= away_min * 60:
        return 'GO', '%s, no local input in the last %d min' % (st, away_min)
    return 'WAIT', '%s, local input %d min ago' % (st, (now - local) // 60)


def main(argv):
    explain = '--explain' in argv
    if argv[:1] == ['gate']:
        away = CFG['away_min']
        if '--away-min' in argv:
            away = float(argv[argv.index('--away-min') + 1])
        verdict, why = gate(away, '--strict' in argv)
        print(verdict if verdict == 'GO' else 'WAIT %s' % why)
        return 0 if verdict == 'GO' else 1
    st, age, _, ev = presence()
    print(st + ('' if age is None else ' (last known, %d min ago)' % age))
    if explain:
        for k, v in ev.items():
            print('  %s: %s' % (k, v))
    return EXIT[st]


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
