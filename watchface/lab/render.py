"""The layout lab's renderer: draws layouts with the real watch code, in the emulator, headless.

    render.py PLATFORM JOBS.jsonl OUTDIR

Each line of JOBS.jsonl is {"id": "...", "msgs": [{name: value, ...}, ...], "wait": ms}: the
messages the phone would send (config, rail, layout), by message key name. The face installed is
the lab's build (lab/build-render.sh): its phone side is a stub, so nothing but these messages
reaches it, and its drawing code logs what each card's text needed and had (LAB_TRACE). For each
job: its messages in order, each waiting for the watch's ack; then OUTDIR/<id>.png (the screen) and
OUTDIR/<id>.trace (the log). Jobs already rendered are skipped, so a run can be resumed; a lost
connection to the emulator is made again. Runs with the pebble tool's own Python.
"""
import json, os, sys, time, threading, uuid
from PIL import Image
from libpebble2.communication import PebbleConnection
from libpebble2.services.appmessage import AppMessageService, Int32, CString, ByteArray
from libpebble2.services.screenshot import Screenshot
from libpebble2.protocol.logs import AppLogMessage, AppLogShippingControl
from pebble_tool.sdk.emulator import ManagedEmulatorTransport
from pebble_tool.commands.install import ToolAppInstaller

HERE = os.path.dirname(os.path.abspath(__file__))
os.environ.setdefault('PEBBLE_QEMU_PATH', os.path.expanduser('~/.local/share/pebble-sdk/SDKs/4.44/toolchain/bin/qemu-pebble'))
os.environ.setdefault('SDL_VIDEODRIVER', 'dummy')
UUID = uuid.UUID('c145e3ed-7cd5-4ade-9223-dcc6c5c4931f')
BUILD = os.path.join(HERE, 'build-render', 'build')


class Watch(object):
    def __init__(self, platform):
        self.platform = platform
        self.keys = json.load(open(os.path.join(BUILD, 'js', 'message_keys.json')))
        self.trace = []
        self.acked = threading.Event()
        self.connect()

    def connect(self):
        for attempt in range(3):
            try:
                self.pebble = PebbleConnection(ManagedEmulatorTransport(self.platform, '4.44'))
                self.pebble.connect()
                self.pebble.run_async()
                ToolAppInstaller(self.pebble, os.path.join(BUILD, 'build-render.pbw'), quiet=True).install()
                time.sleep(2)
                self.am = AppMessageService(self.pebble)
                self.am.register_handler('ack', lambda tid, u: self.acked.set())
                self.am.register_handler('nack', lambda tid, u: self.acked.set())
                self.pebble.register_endpoint(AppLogMessage, self.on_log)
                self.pebble.send_packet(AppLogShippingControl(enable=True))
                self.shot = Screenshot(self.pebble)
                return
            except Exception as e:
                print('connect failed (%s), again' % e, flush=True)
                time.sleep(3)
        raise RuntimeError('no emulator')

    def on_log(self, packet):
        m = packet.message
        m = m.split(b'\x00')[0].decode('utf-8', 'replace') if isinstance(m, bytes) else str(m)
        if m.startswith('LAB'): self.trace.append(m)

    def key(self, name):
        if name in self.keys: return self.keys[name]
        base, off = name.split('+')
        return self.keys[base] + int(off)

    def send(self, msg):
        d = {}
        for k, v in msg.items():
            if v is None: continue
            if isinstance(v, bool): v = int(v)
            if isinstance(v, (int, float)): d[self.key(k)] = Int32(int(v))
            elif isinstance(v, list): d[self.key(k)] = ByteArray(bytes(v))
            else: d[self.key(k)] = CString(str(v))
        for attempt in range(4):
            self.acked.clear()
            self.am.send_message(UUID, d)
            if self.acked.wait(3): return True
        return False

    def render(self, job, outdir):
        del self.trace[:]
        ok = all(self.send(m) for m in job['msgs'])
        time.sleep(job.get('wait', 1200) / 1000.0)
        rows = self.shot.grab_image()
        h, w = len(rows), len(rows[0]) // 3
        data = bytearray()
        for r in rows: data.extend(r)
        Image.frombytes('RGB', (w, h), bytes(data)).save(os.path.join(outdir, job['id'] + '.png'))
        with open(os.path.join(outdir, job['id'] + '.trace'), 'w') as f:
            f.write('\n'.join(self.trace))
        return ok


def main(platform, jobs_path, outdir):
    os.makedirs(outdir, exist_ok=True)
    jobs = [json.loads(l) for l in open(jobs_path) if l.strip()]
    todo = [j for j in jobs if not os.path.exists(os.path.join(outdir, j['id'] + '.png'))]
    watch = Watch(platform) if todo else None
    for job in todo:
        for attempt in range(3):
            try:
                ok = watch.render(job, outdir)
                print(('ok ' if ok else 'lost ') + job['id'], flush=True)
                break
            except Exception as e:
                print('render %s failed (%s), reconnecting' % (job['id'], e), flush=True)
                watch.connect()
    print('rendered %d of %d' % (len(todo), len(jobs)), flush=True)
    os._exit(0)


if __name__ == '__main__':
    main(*sys.argv[1:4])
