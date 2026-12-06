"""Install the standalone AI service and optionally its 1Panel OpenResty route."""
import argparse
import base64
import json
from pathlib import Path
import re
import subprocess
import tempfile

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--host', required=True)
parser.add_argument('--identity', required=True, type=Path)
parser.add_argument('--admin', action='append', default=[], help='Grant an existing DeepCook username admin access')
parser.add_argument('--openresty-container', help='Install the AI route in the existing 1Panel DeepCook site')
parser.add_argument('--admin-build', type=Path, help='Publish the compiled standalone admin console')
args = parser.parse_args()
if any(not re.fullmatch(r'[a-zA-Z0-9_]{3,24}', username) for username in args.admin):
    parser.error('Admins must be existing DeepCook usernames')
if args.openresty_container and not re.fullmatch(r'[a-zA-Z0-9._-]+', args.openresty_container):
    parser.error('Invalid OpenResty container name')
if args.admin_build and not args.openresty_container:
    parser.error('--admin-build needs --openresty-container')

folder = Path(__file__).resolve().parent
files = ('ai.py', 'admin.py', 'admin_changes.py', 'provider.py', 'sessions.py', 'errors.py', 'deepcook-ai.service', 'nginx-ai.conf')
payload = {name: base64.b64encode((folder / name).read_bytes()).decode('ascii') for name in files}
frontend = {}
if args.admin_build:
    index = args.admin_build / 'index.html'
    if not index.is_file():
        parser.error('Run the standalone Vite build first')
    for file in [index, *(args.admin_build / 'assets').iterdir()]:
        name = file.relative_to(args.admin_build).as_posix()
        if name == 'index.html' or (file.is_file() and re.fullmatch(r'assets/[A-Za-z0-9_-]+\.(js|css)', name)):
            frontend[name] = base64.b64encode(file.read_bytes()).decode('ascii')
remote = r'''
import base64
from contextlib import closing
from pathlib import Path
import json
from http.client import HTTPSConnection
import ssl
import sqlite3
import subprocess
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

admin_origin = 'https://deepcook-backend.jijiz.cn'
config = json.loads(CONFIG)
files = config['files']
root = Path('/opt/deepcook-ai')
env = Path('/etc/deepcook-ai.env')

def write(path, content, mode=0o644):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as staged:
        staged.write(content)
        staged_path = Path(staged.name)
    try:
        staged_path.chmod(mode)
        staged_path.replace(path)
    finally:
        staged_path.unlink(missing_ok=True)

def run(*args):
    subprocess.run(args, check=True)

if not Path('/opt/deepcook-community/venv/bin/gunicorn').is_file():
    raise SystemExit('The DeepCook community service must be installed first.')

admins = []
if config['admins']:
    with sqlite3.connect('file:/var/lib/deepcook-community/community.sqlite3?mode=ro', uri=True) as db:
        for username in config['admins']:
            row = db.execute('SELECT id FROM accounts WHERE username=?', (username.lower(),)).fetchone()
            if not row:
                raise SystemExit('Admin username does not exist: ' + username)
            admins.append(row[0])
if not env.exists():
    write(env, b'# Set a new Zhipu standard API key here, then restart deepcook-ai.\n'
               b'# DEEPCOOK_AI_KEY=\n'
               b'DEEPCOOK_AI_ORIGINS=https://deepcook.jijiz.cn\n'
               b'DEEPCOOK_AI_DAILY_REQUESTS=200\n', 0o600)
if admins:
    lines = env.read_text().splitlines()
    existing = [
        token.strip() for line in lines if line.startswith('DEEPCOOK_AI_ADMINS=')
        for token in line.partition('=')[2].split(',') if token.strip()
    ]
    lines = [line for line in lines if not line.startswith('DEEPCOOK_AI_ADMINS=')]
    lines.append('DEEPCOOK_AI_ADMINS=' + ','.join(dict.fromkeys(existing + admins)))
    write(env, ('\n'.join(lines) + '\n').encode(), 0o600)

root.mkdir(mode=0o755, exist_ok=True)
for name in ('ai.py', 'admin.py', 'admin_changes.py', 'provider.py', 'sessions.py', 'errors.py'):
    write(root / name, base64.b64decode(files[name]))
write(Path('/etc/systemd/system/deepcook-ai.service'), base64.b64decode(files['deepcook-ai.service']))
run('systemd-analyze', 'verify', '/etc/systemd/system/deepcook-ai.service')
run('systemctl', 'daemon-reload')
run('systemctl', 'restart', 'deepcook-ai')

def assert_authenticated_boundary(url, host=None):
    status = None
    for attempt in range(20):
        try:
            if host:
                with closing(HTTPSConnection(host, timeout=2, context=ssl.create_default_context())) as connection:
                    connection.request('GET', url, headers={'Origin': admin_origin})
                    with connection.getresponse() as response:
                        status = response.status
                        if status == 401 and response.headers.get('Access-Control-Allow-Origin') == admin_origin:
                            return
            else:
                with urlopen(Request(url, headers={'Origin': admin_origin}), timeout=2) as response:
                    status = response.status
        except HTTPError as exc:
            if exc.code == 401 and exc.headers.get('Access-Control-Allow-Origin') == admin_origin:
                return
            status = exc.code
        except (URLError, OSError):
            pass
        time.sleep(0.35)
    raise RuntimeError(f'Unexpected gateway status: {status}')

def assert_admin_frontend():
    for attempt in range(20):
        try:
            with urlopen(admin_origin + '/admin/', timeout=5) as response:
                if b'DeepCook ' in response.read() and response.headers['Content-Type'].startswith('text/html'):
                    return
        except URLError:
            if attempt == 19:
                raise
        time.sleep(0.35)
    raise RuntimeError('The admin console did not load.')

assert_authenticated_boundary('http://127.0.0.1:8392/deepcook-api/v1/ai/admin')
run('systemctl', 'enable', 'deepcook-ai')

container = config['container']
if container:
    route = Path('/opt/1panel/www/sites/deepcook-backend/proxy/deepcook-ai.conf')
    if not route.parent.is_dir():
        raise SystemExit('DeepCook backend site was not found in 1Panel.')
    previous = route.read_bytes() if route.exists() else None
    configuration = base64.b64decode(files['nginx-ai.conf'])
    if config['frontend']:
        site = route.parent.parent / 'admin'
        assets = site / 'assets'
        assets.mkdir(parents=True, exist_ok=True)
        for name, data in config['frontend'].items():
            if name != 'index.html':
                write(site / name, base64.b64decode(data))
        write(site / 'index.html', base64.b64decode(config['frontend']['index.html']))
    if previous != configuration:
        try:
            write(route, configuration)
            run('docker', 'exec', container, 'openresty', '-t')
            run('docker', 'exec', container, 'openresty', '-s', 'reload')
            assert_authenticated_boundary('/deepcook-api/v1/ai/admin', host='deepcook-backend.jijiz.cn')
            if config['frontend']:
                assert_admin_frontend()
        except Exception:
            if previous is None:
                route.unlink(missing_ok=True)
            else:
                write(route, previous)
            run('docker', 'exec', container, 'openresty', '-t')
            run('docker', 'exec', container, 'openresty', '-s', 'reload')
            raise
    else:
        assert_authenticated_boundary('/deepcook-api/v1/ai/admin', host='deepcook-backend.jijiz.cn')
        if config['frontend']:
            assert_admin_frontend()

key_configured = any(
    line.startswith('DEEPCOOK_AI_KEY=') and bool(line.partition('=')[2].strip())
    for line in env.read_text().splitlines()
)
saved_provider = Path('/var/lib/deepcook-ai/provider.json')
if saved_provider.is_file():
    key_configured = bool(json.loads(saved_provider.read_text()).get('api_key'))
print(json.dumps({'service': 'deepcook-ai', 'proxied': bool(container), 'configured': key_configured,
                  'admins_added': len(admins), 'admin_published': bool(config['frontend'])}))
'''
remote = remote.replace('CONFIG', repr(json.dumps({
    'files': payload, 'admins': args.admin, 'container': args.openresty_container, 'frontend': frontend,
})), 1)
with tempfile.NamedTemporaryFile(prefix='deepcook-ai-ssh-') as identity:
    identity.write(args.identity.read_bytes())
    identity.flush()
    result = subprocess.run([
        'ssh', '-i', identity.name, '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=12',
        '-o', 'StrictHostKeyChecking=yes', args.host, 'python3 -',
    ], input=remote, text=True)
    raise SystemExit(result.returncode)
