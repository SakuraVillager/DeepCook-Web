"""Independent admin authentication, data browsing and validated management."""
from collections import OrderedDict
from contextlib import closing
from http.client import HTTPConnection, HTTPException
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time

from errors import ApiError
from admin_changes import AI_TABLES, COMMUNITY_TABLES, USAGE_FIELDS, day_key, rating_key, record_id, record_request, shape, usage_values
from sessions import cookie_token, session_token_hash

ADMIN_PATH = '/deepcook-api/v1/ai/admin'
ENDPOINTS = frozenset(ADMIN_PATH + suffix for suffix in (
    '', '/access', '/login', '/logout', '/users', '/users/create', '/users/update', '/users/delete',
    '/settings', '/provider', '/provider/check', '/database', '/database/rows',
))
SESSION_SECONDS = 8 * 60 * 60
USERNAME = re.compile(r'[a-zA-Z0-9_]{3,24}')
DUMMY_PASSWORD = 'pbkdf2_sha256$600000$' + '00' * 16 + '$' + '00' * 32

# Each browser table explicitly projects operational data.
TABLES = {
    'accounts': ('community', '用户账号', '''
        SELECT a.id,a.username,p.display_name,a.created_at FROM accounts a
        LEFT JOIN profiles p ON a.owner=p.owner
    ''', ('id:text', 'username:text', 'display_name:text', 'created_at:seconds'), 'username', 'id'),
    'ratings': ('community', '评分', '''
        SELECT r.recipe,COALESCE(a.username,p.display_name) AS author,r.score,
            admin_rating_key(r.recipe,r.owner) AS record_key
        FROM ratings r LEFT JOIN accounts a ON r.owner=a.owner
        LEFT JOIN profiles p ON r.owner=p.owner
    ''', ('recipe:text', 'author:text', 'score:integer'), 'recipe', 'record_key'),
    'posts': ('community', '评论与作业', '''
        SELECT t.id,t.recipe,COALESCE(a.username,p.display_name) AS author,
            CASE t.submission WHEN 1 THEN '作业' ELSE '评论' END AS kind,t.body,t.created_at
        FROM posts t LEFT JOIN accounts a ON t.owner=a.owner
        LEFT JOIN profiles p ON t.owner=p.owner
    ''', ('id:text', 'recipe:text', 'author:text', 'kind:text', 'body:text', 'created_at:milliseconds'), 'created_at', 'id'),
    'photos': ('community', '作业图片记录', '''
        SELECT post_id,recipe,file,size,created_at,published FROM photos
    ''', ('post_id:text', 'recipe:text', 'file:text', 'size:bytes', 'created_at:milliseconds', 'published:boolean'), 'created_at', 'post_id'),
    'account_data': ('community', '账号同步数据', '''
        SELECT d.account_id,a.username,d.revision,
            COALESCE(json_array_length(d.data,'$.favorites'),0) AS favorites,
            COALESCE(json_array_length(d.data,'$.recent'),0) AS recent,
            COALESCE(json_array_length(d.data,'$.recipes'),0) AS recipes,
            length(CAST(d.data AS BLOB)) AS size
        FROM account_data d JOIN accounts a ON a.id=d.account_id
    ''', ('account_id:text', 'username:text', 'revision:integer', 'favorites:integer', 'recent:integer', 'recipes:integer', 'size:bytes'), 'username', 'account_id'),
    'account_media': ('community', '私人图片记录', '''
        SELECT a.username,m.size,m.created_at,m.linked FROM account_media m
        JOIN accounts a ON a.owner=m.owner
    ''', ('username:text', 'size:bytes', 'created_at:seconds', 'linked:boolean'), 'created_at', 'username'),
    'ai_account_access': ('ai', 'AI 账号权限', '''
        SELECT account_id,enabled,daily_limit FROM ai_account_access
    ''', ('account_id:text', 'enabled:boolean', 'daily_limit:integer'), 'account_id', 'account_id'),
    'ai_daily_usage': ('ai', 'AI 每日用量', '''
        SELECT day,requests,completed,failed,cancelled,usage_reported,input_tokens,output_tokens FROM ai_daily_usage
    ''', ('day:date', 'requests:integer', 'completed:integer', 'failed:integer', 'cancelled:integer',
          'usage_reported:integer', 'input_tokens:integer', 'output_tokens:integer'), 'day', 'day'),
    'ai_chat_log': ('ai', '聊天记录', '''
        SELECT created_at,username,question,route,status,problem,output,id
        FROM ai_chat_log WHERE created_at > CAST(strftime('%s','now','-7 days') AS INTEGER)
    ''', ('created_at:seconds', 'username:text', 'question:text', 'route:text', 'status:text', 'problem:text',
          'output:text', 'id:text'), 'created_at', 'id'),
}


def query_params(environ):
    try:
        pairs = parse_qs(environ.get('QUERY_STRING', ''), max_num_fields=8)
    except ValueError:
        raise ApiError(400, '搜索参数格式不正确。') from None
    return {key: values[0] for key, values in pairs.items()}


def read_body(environ, fields, maximum=2048):
    if environ.get('CONTENT_TYPE', '').partition(';')[0].strip().lower() != 'application/json':
        raise ApiError(415, '请求格式不正确。')
    try:
        length = int(environ.get('CONTENT_LENGTH') or '0')
        data = json.loads(environ['wsgi.input'].read(length)) if 0 < length <= maximum else None
    except (ValueError, RecursionError):
        data = None
    if not isinstance(data, dict) or data.keys() != fields:
        raise ApiError(400, '请求格式不正确。')
    return data


def text_param(params, key, limit):
    value = params.get(key, '').strip()
    if len(value) > limit or '\ufffd' in value:
        raise ApiError(400, '搜索内容过长或格式不正确。')
    return value


def table_rows(db, params, quota_path, provision_token=None):
    name = params.get('table')
    if name not in TABLES:
        raise ApiError(404, '找不到这张数据表。')
    source, _, select, fields, default_sort, tie_breaker = TABLES[name]
    columns = tuple(tuple(field.split(':', 1)) for field in fields)
    names = [column for column, _ in columns]
    row_names = [*names, 'record_key'] if name == 'ratings' else names
    if name == 'ratings':
        db.create_function('admin_rating_key', 2, lambda recipe, owner: rating_key(provision_token, recipe, owner) if provision_token else None,
                           deterministic=True)
    search = text_param(params, 'q', 120)
    field = params.get('column')
    sort = params.get('sort', default_sort)
    direction = params.get('direction', 'desc' if sort == 'created_at' or sort == 'day' else 'asc')
    try:
        page = int(params.get('page', 1))
        size = int(params.get('size', 25))
    except ValueError:
        raise ApiError(400, '页码格式不正确。') from None
    if sort not in names or (field and field not in names) or direction not in ('asc', 'desc') or not 1 <= page <= 100_000 or size not in (25, 50, 100):
        raise ApiError(400, '筛选或分页参数无效。')

    criteria = [field] if field else names
    matches = ' OR '.join(f'instr(lower(CAST("{key}" AS TEXT)), lower(?)) > 0' for key in criteria)
    where = ' WHERE ' + matches if search else ''
    values = [search] * len(criteria) if search else []
    order = f' ORDER BY "{sort}" {direction}, "{tie_breaker}" ASC'
    dataset = f'FROM ({select}) AS entries{where}'

    def read(connection):
        count = connection.execute('SELECT COUNT(*) ' + dataset, values).fetchone()[0]
        current = min(page, max(1, (count + size - 1) // size))
        rows = connection.execute('SELECT * ' + dataset + order + ' LIMIT ? OFFSET ?', [*values, size, (current - 1) * size])
        return {
            'table': name, 'page': current, 'total': count, 'size': size,
            'sort': sort, 'direction': direction,
            'columns': [{'name': key, 'type': kind} for key, kind in columns],
            'rows': [dict(zip(row_names, row)) for row in rows],
        }

    if source == 'community':
        return read(db)
    with closing(sqlite3.connect(Path(quota_path).resolve().as_uri() + '?mode=ro', uri=True, timeout=1)) as quota:
        return read(quota)


class AdminConsole:
    def __init__(self, quota, admins, secure_cookies=True, provision_token=None):
        self.quota = quota
        self.admins = frozenset(admin_id for admin_id in admins if admin_id)
        self.secure_cookies = secure_cookies
        self.provision_token = provision_token
        self.cookie_name = '__Host-deepcook_admin' if secure_cookies else 'deepcook_admin'
        self.lock = Lock()
        self.password_lock = Lock()
        self.login_limits = OrderedDict()
        with closing(self.connect()) as store, store:
            store.execute('''
                CREATE TABLE IF NOT EXISTS admin_sessions (
                    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL,
                    password_version TEXT NOT NULL, expires_at INTEGER NOT NULL
                )
            ''')
            store.execute('CREATE INDEX IF NOT EXISTS admin_sessions_account ON admin_sessions(account_id,expires_at)')

    def connect(self):
        return sqlite3.connect(self.quota.path, timeout=2)

    def cookie(self, token=''):
        age = SESSION_SECONDS if token else 0
        secure = '; Secure' if self.secure_cookies else ''
        return ('Set-Cookie', f'{self.cookie_name}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}')

    def limit_login(self, username, environ):
        peer = environ.get('HTTP_X_REAL_IP') or environ.get('REMOTE_ADDR', 'unknown')
        now = time.monotonic()
        keys = (('global', 24, 60), ('ip:' + peer, 10, 900), ('name:' + username, 10, 900))
        with self.lock:
            current = []
            for key, limit, period in keys:
                start, count = self.login_limits.get(key, (now, 0))
                if now - start >= period:
                    start, count = now, 0
                if count >= limit:
                    raise ApiError(429, '登录尝试过多，请稍后再试。')
                current.append((key, (start, count + 1)))
            for key, entry in current:
                self.login_limits[key] = entry
                self.login_limits.move_to_end(key)
            while len(self.login_limits) > 1024:
                self.login_limits.popitem(last=False)

    @staticmethod
    def password_version(password_hash):
        return hashlib.sha256(password_hash.encode()).hexdigest()

    def login(self, db, environ, headers):
        data = read_body(environ, {'username', 'password'})
        username, password = data['username'], data['password']
        if not isinstance(username, str) or not USERNAME.fullmatch(username) or not isinstance(password, str) or not 6 <= len(password) <= 128:
            raise ApiError(400, '请输入有效的管理员用户名和密码。')
        try:
            password_bytes = password.encode('utf-8')
        except UnicodeError:
            raise ApiError(400, '密码包含无法处理的字符。') from None
        username = username.lower()
        self.limit_login(username, environ)
        row = db.execute('SELECT id, username, password_hash FROM accounts WHERE username=?', (username,)).fetchone()
        permitted = bool(row and row[0] in self.admins)
        stored = row[2] if permitted else DUMMY_PASSWORD
        if not self.password_lock.acquire(blocking=False):
            raise ApiError(429, '登录服务正忙，请稍后再试。')
        try:
            _, rounds, salt, digest = stored.split('$')
            actual = hashlib.pbkdf2_hmac('sha256', password_bytes, bytes.fromhex(salt), int(rounds)).hex()
        finally:
            self.password_lock.release()
        if not hmac.compare_digest(actual, digest) or not permitted:
            raise ApiError(401, '用户名、密码或管理员权限不正确。')

        token = secrets.token_hex(32)
        token_hash = session_token_hash(token)
        previous = cookie_token(environ, self.cookie_name)
        with closing(self.connect()) as store, store:
            store.execute('DELETE FROM admin_sessions WHERE expires_at<=? OR token_hash=?',
                          (int(time.time()), session_token_hash(previous)))
            store.execute('INSERT INTO admin_sessions VALUES(?,?,?,?)',
                          (token_hash, row[0], self.password_version(stored), int(time.time()) + SESSION_SECONDS))
            store.execute('''
                DELETE FROM admin_sessions WHERE account_id=? AND token_hash NOT IN
                (SELECT token_hash FROM admin_sessions WHERE account_id=? ORDER BY expires_at DESC,rowid DESC LIMIT 5)
            ''', (row[0], row[0]))
        headers.append(self.cookie(token))
        return {'username': username}

    def session(self, db, environ):
        token = cookie_token(environ, self.cookie_name)
        if token:
            with closing(self.connect()) as store:
                session = store.execute(
                    'SELECT account_id,password_version FROM admin_sessions WHERE token_hash=? AND expires_at>?',
                    (session_token_hash(token), int(time.time())),
                ).fetchone()
            if session and session[0] in self.admins:
                account = db.execute('SELECT username,password_hash FROM accounts WHERE id=?', (session[0],)).fetchone()
                if account and hmac.compare_digest(self.password_version(account[1]), session[1]):
                    return account[0]
        raise ApiError(401, '请登录管理后台。')

    def users(self, db, params):
        search = text_param(params, 'search', 64).lower()
        after = text_param(params, 'after', 24).lower()
        if after and not USERNAME.fullmatch(after):
            raise ApiError(400, '分页参数不正确。')
        rows = db.execute('''
            SELECT a.id,a.username,p.display_name,a.created_at,
                (SELECT COUNT(*) FROM sessions s WHERE s.account_id=a.id AND s.expires_at>?) AS active_sessions
            FROM accounts a LEFT JOIN profiles p ON a.owner=p.owner
            WHERE a.username>? AND (instr(a.username,?)>0 OR instr(lower(p.display_name),?)>0)
            ORDER BY a.username LIMIT 31
        ''', (int(time.time()), after, search, search)).fetchall()
        selected = rows[:30]
        users = self.quota.account_access((row[0], row[1]) for row in selected)
        for user, row in zip(users, selected):
            user.update(displayName=row[2], createdAt=row[3], activeSessions=row[4], administrator=row[0] in self.admins)
        return {'users': users, 'next': rows[29][1] if len(rows) > 30 else None, 'canManage': bool(self.provision_token)}

    def community_write(self, data, action=''):
        if not self.provision_token:
            raise ApiError(503, '社区管理服务尚未配置。')
        path = '/internal/admin/accounts' + ('?action=' + action if action else '')
        try:
            with closing(HTTPConnection('127.0.0.1', 8391, timeout=6)) as connection:
                connection.request('POST', path, json.dumps(data, ensure_ascii=False).encode(), {
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer ' + self.provision_token,
                })
                with connection.getresponse() as response:
                    status = response.status
                    result = json.loads(response.read(4096))
        except (OSError, HTTPException, ValueError):
            raise ApiError(503, '暂时无法确认操作结果，请先刷新列表。') from None
        if status in (400, 404, 405, 409, 429) and isinstance(result, dict) and isinstance(result.get('error'), str):
            raise ApiError(status, result['error'])
        if status != 200 or not isinstance(result, dict):
            raise ApiError(503, '社区管理服务暂不可用，请稍后再试。')
        return result

    def create_user(self, environ):
        result = self.community_write(read_body(environ, {'username', 'password'}))
        if not all(field in result for field in ('id', 'username', 'displayName', 'createdAt')):
            raise ApiError(503, '暂时无法确认账号是否已创建，请刷新列表。')
        access = self.quota.account_access([(result['id'], result['username'])])[0]
        return {**result, **access, 'administrator': False, 'activeSessions': 0}

    def delete_user(self, environ):
        data = read_body(environ, {'id'})
        account_id = record_id(data['id'])
        if account_id in self.admins:
            raise ApiError(403, '管理员账号受保护。')
        self.community_write(data, 'delete')
        with closing(self.connect()) as store, store:
            store.execute('DELETE FROM ai_account_access WHERE account_id=?', (account_id,))
            store.execute('DELETE FROM chat_quota WHERE bucket=?', ('account:' + account_id,))
            store.execute('DELETE FROM admin_sessions WHERE account_id=?', (account_id,))
        return {'ok': True}

    def write_record(self, db, environ):
        data = read_body(environ, {'table', 'operation', 'key', 'values'}, maximum=12288)
        table, operation, key, values = record_request(data)
        if table in COMMUNITY_TABLES:
            return self.community_write(data, 'records')
        if table == 'ai_account_access':
            if operation == 'delete':
                account_id = record_id(shape(key, 'account_id')['account_id'])
                with closing(self.connect()) as store, store:
                    changed = store.execute('DELETE FROM ai_account_access WHERE account_id=?', (account_id,))
                    if changed.rowcount != 1:
                        raise ApiError(404, '该权限记录已不存在。')
            else:
                if operation == 'create':
                    account_id = record_id(shape(values, 'account_id', 'enabled', 'daily_limit')['account_id'])
                else:
                    account_id = record_id(shape(key, 'account_id')['account_id'])
                    shape(values, 'enabled', 'daily_limit')
                if not db.execute('SELECT 1 FROM accounts WHERE id=?', (account_id,)).fetchone():
                    raise ApiError(404, '该账号不存在。')
                self.quota.update_account(account_id, values['enabled'], values['daily_limit'], operation=operation)
        elif table == 'ai_daily_usage':
            with closing(self.connect()) as store, store:
                if operation == 'create':
                    shape(values, 'day', *USAGE_FIELDS)
                    try:
                        columns = ','.join(USAGE_FIELDS)
                        store.execute(f'INSERT INTO ai_daily_usage(day,{columns}) VALUES(?,?,?,?,?,?,?,?)',
                                      (day_key(values['day']), *usage_values(values)))
                    except sqlite3.IntegrityError:
                        raise ApiError(409, '这一天已有用量记录，请编辑已有记录。') from None
                else:
                    day = day_key(shape(key, 'day')['day'])
                    if operation == 'delete':
                        changed = store.execute('DELETE FROM ai_daily_usage WHERE day=?', (day,))
                    else:
                        shape(values, *USAGE_FIELDS)
                        assignments = ','.join(f'{field}=?' for field in USAGE_FIELDS)
                        changed = store.execute(f'UPDATE ai_daily_usage SET {assignments} WHERE day=?', (*usage_values(values), day))
                    if changed.rowcount != 1:
                        raise ApiError(404, '该日期的用量记录已不存在。')
        elif table == 'ai_chat_log' and operation == 'delete':
            log_id = record_id(shape(key, 'id')['id'])
            with closing(self.connect()) as store, store:
                changed = store.execute('DELETE FROM ai_chat_log WHERE id=?', (log_id,))
                if changed.rowcount != 1:
                    raise ApiError(404, '这条聊天记录已不存在。')
        else:
            raise ApiError(405, '这张表不支持这个操作。')
        return {'ok': True}

    def dispatch(self, db, environ, path, headers, providers, verify_provider):
        method = environ['REQUEST_METHOD']
        if path == ADMIN_PATH + '/login' and method == 'POST':
            return self.login(db, environ, headers)
        if path == ADMIN_PATH + '/logout' and method == 'POST':
            token = cookie_token(environ, self.cookie_name)
            if token:
                with closing(self.connect()) as store, store:
                    store.execute('DELETE FROM admin_sessions WHERE token_hash=?', (session_token_hash(token),))
            headers.append(self.cookie())
            return {'ok': True}
        username = self.session(db, environ)
        if path == ADMIN_PATH + '/access' and method == 'GET':
            return {'username': username}
        if path == ADMIN_PATH + '/database' and method == 'GET':
            return {'tables': [
                {'name': key, 'source': definition[0], 'label': definition[1],
                 'write': ('accounts' if key == 'accounts' and self.provision_token else
                           'records' if key in AI_TABLES or (key in COMMUNITY_TABLES and self.provision_token) else
                           'delete' if key == 'ai_chat_log' else None)}
                for key, definition in TABLES.items()
            ]}
        if path == ADMIN_PATH + '/database/rows' and method == 'GET':
            return table_rows(db, query_params(environ), self.quota.path, self.provision_token)
        if path == ADMIN_PATH + '/database/rows' and method == 'POST':
            return self.write_record(db, environ)
        if path == ADMIN_PATH + '/users' and method == 'GET':
            return self.users(db, query_params(environ))
        if path == ADMIN_PATH + '/users/create' and method == 'POST':
            return self.create_user(environ)
        if path == ADMIN_PATH + '/users/update' and method == 'POST':
            return self.community_write(read_body(environ, {'id', 'username', 'displayName', 'password'}), 'update')
        if path == ADMIN_PATH + '/users/delete' and method == 'POST':
            return self.delete_user(environ)
        if path == ADMIN_PATH + '/users' and method == 'POST':
            data = read_body(environ, {'id', 'enabled', 'dailyLimit'})
            account_id = data['id']
            if not isinstance(account_id, str):
                raise ApiError(400, '账号 ID 无效。')
            account = db.execute('SELECT id, username FROM accounts WHERE id=?', (account_id,)).fetchone()
            if not account:
                raise ApiError(404, '该账号不存在。')
            self.quota.update_account(account_id, data['enabled'], data['dailyLimit'])
            return self.quota.account_access([account])[0]
        if path == ADMIN_PATH + '/settings' and method == 'POST':
            data = read_body(environ, {'paused', 'dailyLimit'})
            self.quota.update_settings(data['paused'], data['dailyLimit'])
        elif path in (ADMIN_PATH + '/provider', ADMIN_PATH + '/provider/check') and method == 'POST':
            data = read_body(environ, {'endpoint', 'model', 'apiKey'})
            if path.endswith('/check'):
                verify_provider(providers.prepare(data), force=True)
                return {'ok': True}
            providers.update(data, verify_provider)
        elif path != ADMIN_PATH or method != 'GET':
            raise ApiError(405, '不支持的操作。')
        connection = providers.summary()
        return {
            **self.quota.summary(),
            'configured': connection['hasKey'],
            'model': connection['model'],
            'connection': connection,
        }
