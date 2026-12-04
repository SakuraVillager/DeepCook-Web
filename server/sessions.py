"""Shared parsing and lookup for DeepCook session cookies."""
import hashlib
import re
import time
from http.cookies import SimpleCookie, CookieError

from errors import ApiError


def cookie_name(secure=True):
    return '__Host-deepcook_session' if secure else 'deepcook_session'


def cookie_token(environ, name):
    cookie = SimpleCookie()
    try:
        cookie.load(environ.get('HTTP_COOKIE', ''))
    except CookieError:
        return ''
    token = cookie[name].value if name in cookie else ''
    return token if re.fullmatch(r'[a-f0-9]{64}', token) else ''


def session_token_hash(token):
    return hashlib.sha256(token.encode('ascii')).hexdigest()


def current_account_id(db, environ, name, required=False):
    token = cookie_token(environ, name)
    row = db.execute(
        'SELECT accounts.id FROM sessions JOIN accounts ON accounts.id=sessions.account_id WHERE token_hash=? AND expires_at>?',
        (session_token_hash(token), int(time.time())),
    ).fetchone() if token else None
    account_id = row[0] if row else None
    expected = environ.get('HTTP_X_DEEPCOOK_ACCOUNT')
    if expected and account_id != expected:
        raise ApiError(401, '登录会话已失效，请重新登录。')
    if required and not account_id:
        raise ApiError(401, '请先登录再使用小厨。')
    return account_id
