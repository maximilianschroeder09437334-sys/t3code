"""Tests for maxi_home.py (Maxi D127/D128). Fake tailscale status/ping, fake Sunshine log, temp state dir.
Run: python fast.py py -3.11 -m pytest -q -p no:cacheprovider test_maxi_home.py
"""
import ipaddress, json, os, sys, time
from datetime import datetime
from types import SimpleNamespace

import pytest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import maxi_home as m  # noqa: E402

NOW = time.time()
HOME_NET = ipaddress.ip_network('192.168.178.0/24')
HOME_V6 = ipaddress.ip_network('2a00:1450:4001:80b::/64')
OWN_PUBLIC = '93.184.216.34'
ADDRS = ['192.168.178.40', '192.168.178.0', OWN_PUBLIC, '8.8.8.8', '10.9.8.7', '2a00:1450:4001:80b',
         '2606:4700', '100.101.102.103']


def status(online=True, active=True, cur='', relay='fra'):
    return {'Self': {'Addrs': [OWN_PUBLIC + ':41641', '192.168.178.2:41641']},
            'Peer': {'k': {'HostName': 'localhost', 'DNSName': 'ipad-9th-gen-wifi.tail1234.ts.net.', 'OS': 'iOS',
                           'Online': online, 'Active': active, 'CurAddr': cur, 'Relay': relay,
                           'TailscaleIPs': ['100.101.102.103']}}}


def ping(ep):
    return 'pong from ipad (100.101.102.103) via %s in 21ms\n' % ep


@pytest.fixture
def env(tmp_path, monkeypatch):
    """Returns a setter: env(status=..., ping=..., idle=..., sessions=[(start, end|None)])."""
    monkeypatch.setattr(m._state, 'STATE_DIR', str(tmp_path))
    log = tmp_path / 'sunshine.log'
    log.write_text('')
    monkeypatch.setitem(m.CFG, 'sunshine_log', str(log))
    monkeypatch.setattr(m, 'own_networks', lambda: [HOME_NET, HOME_V6])
    st = SimpleNamespace(status=None, ping=None, idle=3600.0)
    monkeypatch.setattr(m, 'tailscale_status', lambda: st.status)
    monkeypatch.setattr(m, '_run', lambda args, timeout: st.ping if args[1] == 'ping' else None)
    monkeypatch.setattr(m, 'idle_s', lambda: st.idle)

    def set_(status=None, ping=None, idle=3600.0, sessions=()):
        st.status, st.ping, st.idle = status, ping, idle
        lines = []
        stamp = lambda t: datetime.fromtimestamp(t).strftime('%Y-%m-%d %H:%M:%S') + '.123'
        for s, e in sessions:
            lines.append('[%s]: Info: New streaming session started' % stamp(s))
            lines.append('[%s]: Info: CLIENT CONNECTED' % stamp(s + 0.4))
            if e is not None:
                lines.append('[%s]: Info: CLIENT DISCONNECTED' % stamp(e))
        log.write_text('\n'.join(lines) + '\n')
    set_.cache = lambda: json.load(open(m.cache_path()))
    set_.seed = lambda state, ts: m._state.save(m.cache_path(), {'state': state, 'ts': ts})
    return set_


def test_home_lan_v4(env):
    env(status(), ping('192.168.178.40:41641'))
    assert m.presence(NOW)[0] == 'HOME'
    assert env.cache()['state'] == 'HOME'


def test_hairpin_own_public_endpoint_is_home(env):
    env(status(), ping(OWN_PUBLIC + ':41641'))
    assert m.presence(NOW)[0] == 'HOME'


def test_ipv6_same_64_is_home(env):
    env(status(), ping('[2a00:1450:4001:80b::abcd]:41641'))
    assert m.presence(NOW)[0] == 'HOME'


def test_away_public(env):
    env(status(), ping('8.8.8.8:41641'))
    st, age, _, ev = m.presence(NOW)
    assert (st, age, ev) == ('AWAY', None, {'ipad-9th-gen-wifi': 'away'})


def test_away_public_v6(env):
    env(status(), ping('[2606:4700::1111]:41641'))
    assert m.presence(NOW)[0] == 'AWAY'


def test_derp_only_is_no_evidence(env):
    env(status(), 'pong from ipad (100.101.102.103) via DERP(fra) in 40ms\n')
    st, _, _, ev = m.presence(NOW)
    assert (st, ev['ipad-9th-gen-wifi']) == ('UNKNOWN', 'relay')


def test_private_but_not_ours_is_no_evidence(env):
    env(status(), ping('10.9.8.7:41641'))
    assert m.presence(NOW)[0] == 'UNKNOWN'


def test_ping_fails_falls_back_to_curaddr_only_when_active(env):
    env(status(active=True, cur='8.8.8.8:41641'), None)
    assert m.presence(NOW)[0] == 'AWAY'
    os.remove(m.cache_path())
    env(status(active=False, cur='8.8.8.8:41641'), None)
    assert m.presence(NOW)[0] == 'UNKNOWN'


def test_offline_uses_cached_away_within_max_age(env):
    env(status(online=False))
    env.seed('AWAY', NOW - 3600)
    st, age, _, ev = m.presence(NOW)
    assert (st, round(age), ev['ipad-9th-gen-wifi']) == ('AWAY', 60, 'offline')


def test_offline_cached_away_too_old_is_unknown(env):
    env(status(online=False), idle=(m.CFG['away_max_age_h'] + 2) * 3600)  # no input since he left
    env.seed('AWAY', NOW - (m.CFG['away_max_age_h'] + 1) * 3600)
    assert m.presence(NOW)[0] == 'UNKNOWN'


def test_tailscale_missing_and_no_cache_is_unknown(env):
    env(None)
    st, _, _, ev = m.presence(NOW)
    assert (st, ev['ipad-9th-gen-wifi']) == ('UNKNOWN', 'missing')


def test_local_input_after_cached_away_means_home(env):
    env(status(online=False), idle=120)
    env.seed('AWAY', NOW - 3600)
    assert m.presence(NOW)[0] == 'HOME'
    assert env.cache() == {'state': 'HOME', 'ts': pytest.approx(NOW - 120)}
    assert m.gate(20, False, NOW)[0] == 'WAIT'


def test_remote_input_inside_closed_stream_never_counts(env):
    env(status(online=False), idle=300, sessions=[(NOW - 600, NOW - 200)])
    env.seed('AWAY', NOW - 3600)
    st, _, local, _ = m.presence(NOW)
    assert (st, local) == ('AWAY', None)


def test_remote_input_inside_open_stream_never_counts(env):
    env(status(), ping('192.168.178.40:41641'), idle=30, sessions=[(NOW - 600, None)])
    assert m.gate(20, False, NOW)[0] == 'GO'


def test_input_after_stream_end_plus_grace_is_local(env):
    env(status(), ping('192.168.178.40:41641'), idle=60, sessions=[(NOW - 600, NOW - 300)])
    verdict, why = m.gate(20, False, NOW)
    assert verdict == 'WAIT' and 'local input 1 min ago' in why


def test_stale_open_session_is_capped(env, monkeypatch):
    monkeypatch.setitem(m.CFG, 'stream_max_h', 1)
    env(status(), ping('192.168.178.40:41641'), idle=60, sessions=[(NOW - 3 * 3600, None)])
    assert m.gate(20, False, NOW)[0] == 'WAIT'


def test_gate_away_goes_despite_recent_input_unless_strict(env):
    env(status(), ping('8.8.8.8:41641'), idle=60)
    assert m.gate(20, False, NOW)[0] == 'GO'
    verdict, why = m.gate(20, True, NOW)
    assert verdict == 'WAIT' and why.startswith('AWAY, local input')


def test_gate_home_goes_after_quiet_window(env):
    env(status(), ping('192.168.178.40:41641'), idle=25 * 60)
    assert m.gate(20, False, NOW) == ('GO', 'HOME, no local input in the last 20 min')
    env(status(), ping('192.168.178.40:41641'), idle=5 * 60)
    assert m.gate(20, False, NOW)[0] == 'WAIT'


def test_own_networks_ipv6_without_netmask_is_64(monkeypatch):
    import psutil
    A = lambda fam, addr, mask: SimpleNamespace(family=fam, address=addr, netmask=mask)
    monkeypatch.setattr(psutil, 'net_if_addrs', lambda: {'eth': [
        A(2, '192.168.178.2', '255.255.255.0'), A(23, '2a00:1450:4001:80b::2', None),
        A(23, 'fe80::1%12', None), A(2, '127.0.0.1', '255.0.0.0'), A(2, '100.101.102.1', '255.192.0.0'),
        A(23, 'fd7a:115c:a1e0::1', None)]})
    assert m.own_networks() == [HOME_NET, HOME_V6]


def test_no_address_in_stdout_or_cache(env, capsys):
    for ep in ('8.8.8.8:41641', '192.168.178.40:41641', '[2a00:1450:4001:80b::abcd]:41641'):
        env(status(cur=ep), ping(ep), idle=60, sessions=[(NOW - 600, NOW - 500)])
        m.main(['--explain'])
        m.main(['gate', '--away-min', '20'])
        m.main(['gate', '--strict'])
        raw = open(m.cache_path()).read()
        assert set(json.loads(raw)) == {'state', 'ts'}
        out = capsys.readouterr()
        for a in ADDRS:
            assert a not in out.out + out.err + raw
