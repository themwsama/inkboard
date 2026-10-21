"""P1: sample core phys_footprint (proc_pid_rusage) + RSS and WebContent footprint for the spike app."""
import ctypes, json, os, re, subprocess, sys, time

libc = ctypes.CDLL('/usr/lib/libSystem.B.dylib')
APP, OUT, ROUNDS = sys.argv[1], sys.argv[2], int(sys.argv[3])
MB = 2 ** 20

def phys_footprint(pid):
    buf = (ctypes.c_uint64 * 32)()  # rusage_info_v0: uuid[16], then u64 fields; phys_footprint is the 8th u64
    if libc.proc_pid_rusage(pid, 0, ctypes.byref(buf)) != 0:
        return None
    return buf[2 + 7] / MB

def rss(pid):
    out = subprocess.run(['ps', '-o', 'rss=', '-p', str(pid)], capture_output=True, text=True).stdout.strip()
    return int(out) / 1024 if out else None

def webcontent_pids():
    out = subprocess.run(['pgrep', '-f', 'com.apple.WebKit.WebContent'], capture_output=True, text=True).stdout
    return {int(p) for p in out.split()}

def footprint(pid):
    j = f'{OUT}.fp.json'
    subprocess.run(['footprint', '-j', j, '-p', str(pid)], capture_output=True)
    try:
        data = json.load(open(j))
        os.remove(j)
        return data['processes'][0]['footprint'] / MB
    except Exception as e:
        return f'err {e}'

rows = []
for r in range(ROUNDS):
    before = webcontent_pids()
    env = dict(os.environ, INK_SPIKE_STAY='1', INK_SPIKE_OUT=f'{OUT}.reports.jsonl')
    app = subprocess.Popen([f'{APP}/Contents/MacOS/inkboard-spike'], env=env)
    time.sleep(15)
    wc = sorted(webcontent_pids() - before)
    samples = []
    for _ in range(3):
        time.sleep(10)
        samples.append({'coreFootprintMB': phys_footprint(app.pid), 'coreRssMB': rss(app.pid),
                        'webContent': {p: footprint(p) for p in wc}})
    app.terminate(); app.wait()
    time.sleep(3)
    row = {'round': r, 'webContentPids': len(wc), 'samples': samples}
    rows.append(row)
    print(json.dumps(row, default=lambda v: round(v, 2)))
json.dump(rows, open(OUT, 'w'))
