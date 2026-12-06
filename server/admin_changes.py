"""Validated writes for the records exposed by the admin console."""
from datetime import date
import hashlib
import hmac
import re
import sqlite3
import time

from errors import ApiError

COMMUNITY_TABLES = frozenset(('ratings', 'posts'))
AI_TABLES = frozenset(('ai_account_access', 'ai_daily_usage'))
USAGE_FIELDS = ('requests', 'completed', 'failed', 'cancelled', 'usage_reported', 'input_tokens', 'output_tokens')
POST_ID = re.compile(r'post-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}\Z')


def shape(value, *fields):
    if not isinstance(value, dict) or value.keys() != set(fields):
        raise ApiError(400, '记录字段不正确。')
    return value


def integer(value, minimum, maximum):
    if type(value) is not int or not minimum <= value <= maximum:
        raise ApiError(400, f'数值需为 {minimum}–{maximum} 的整数。')
    return value


def text(value, maximum):
    if not isinstance(value, str) or len(value) > maximum or '\0' in value:
        raise ApiError(400, '文本格式不正确或超过长度限制。')
    try:
        value.encode('utf-8')
    except UnicodeError:
        raise ApiError(400, '文本包含无效字符。') from None
    return value.strip()


def record_id(value):
    if not isinstance(value, str) or not re.fullmatch(r'[a-zA-Z0-9_-]{1,128}', value):
        raise ApiError(400, '记录标识无效。')
    return value


def rating_key(token, recipe, owner):
    return hmac.new(token.encode(), (recipe + '\0' + owner).encode(), hashlib.sha256).hexdigest()


def remove_photos(db, field, value):
    # Callers supply a fixed column and own the write transaction.
    db.execute(f'INSERT OR IGNORE INTO photo_garbage SELECT file FROM photos WHERE {field}=?', (value,))
    db.execute(f'DELETE FROM photos WHERE {field}=?', (value,))


def record_request(data):
    form = shape(data, 'table', 'operation', 'key', 'values')
    table, operation, key, values = (form[name] for name in ('table', 'operation', 'key', 'values'))
    if not isinstance(table, str) or operation not in ('create', 'update', 'delete'):
        raise ApiError(400, '记录操作无效。')
    if operation == 'create':
        shape(key)
    if operation == 'delete':
        shape(values)
    return table, operation, key, values


def community_record(app, data):
    table, operation, key, values = record_request(data)
    if table not in COMMUNITY_TABLES:
        raise ApiError(405, '这张表不支持记录编辑。')
    app.limit(('admin', 'records'), 120, 60)
    db = app.db
    with app.lock:
        db.execute('BEGIN IMMEDIATE')
        try:
            if operation == 'create':
                fields = ('score',) if table == 'ratings' else ('id', 'kind', 'body')
                shape(values, 'recipe', 'username', *fields)
                recipe = record_id(values['recipe'])
                if recipe not in app.recipes:
                    raise ApiError(404, '找不到支持公开交流的菜谱。')
                username = text(values['username'], 24).lower()
                account = db.execute('SELECT owner FROM accounts WHERE username=?', (username,)).fetchone()
                if not account:
                    raise ApiError(404, '找不到这个作者账号。')
                if table == 'ratings':
                    try:
                        db.execute('INSERT INTO ratings(recipe,owner,score) VALUES(?,?,?)',
                                   (recipe, account[0], integer(values['score'], 1, 10)))
                    except sqlite3.IntegrityError:
                        raise ApiError(409, '这个账号已评过这道菜，请修改原有评分。') from None
                else:
                    post_id = record_id(values['id'])
                    if not POST_ID.fullmatch(post_id):
                        raise ApiError(400, '评论或作业标识无效。')
                    kind, body = post_fields(values)
                    fields = (recipe, account[0], kind, body)
                    existing = db.execute('SELECT recipe,owner,submission,body FROM posts WHERE id=?', (post_id,)).fetchone()
                    if not existing:
                        db.execute('INSERT INTO posts VALUES(?,?,?,?,?,?)', (post_id, *fields, int(time.time() * 1000)))
                    elif tuple(existing) != fields:
                        raise ApiError(409, '这条记录已经变更，请刷新列表。')
            elif table == 'ratings':
                shape(key, 'recipe', 'record_key')
                recipe = record_id(key['recipe'])
                reference = record_id(key['record_key'])
                owner = next((row[0] for row in db.execute('SELECT owner FROM ratings WHERE recipe=?', (recipe,))
                              if hmac.compare_digest(rating_key(app.provision_token, recipe, row[0]), reference)), None)
                if owner is None:
                    raise ApiError(404, '这条评分已不存在，请刷新列表。')
                if operation == 'update':
                    shape(values, 'score')
                    db.execute('UPDATE ratings SET score=? WHERE recipe=? AND owner=?',
                               (integer(values['score'], 1, 10), recipe, owner))
                else:
                    db.execute('DELETE FROM ratings WHERE recipe=? AND owner=?', (recipe, owner))
            else:
                post_id = record_id(shape(key, 'id')['id'])
                if not db.execute('SELECT 1 FROM posts WHERE id=?', (post_id,)).fetchone():
                    raise ApiError(404, '这条记录已不存在，请刷新列表。')
                if operation == 'update':
                    shape(values, 'kind', 'body', 'removePhoto')
                    kind, body = post_fields(values)
                    if type(values['removePhoto']) is not bool:
                        raise ApiError(400, '请选择是否移除附图。')
                    db.execute('UPDATE posts SET submission=?,body=? WHERE id=?', (kind, body, post_id))
                    if not kind or values['removePhoto']:
                        remove_photos(db, 'post_id', post_id)
                else:
                    remove_photos(db, 'post_id', post_id)
                    db.execute('DELETE FROM posts WHERE id=?', (post_id,))
            db.execute('COMMIT')
        except Exception:
            db.execute('ROLLBACK')
            raise
        if table == 'posts' and operation != 'create':
            app.prune()
    return {'ok': True}


def post_fields(values):
    kind = values['kind']
    body = text(values['body'], 2000)
    if kind not in ('评论', '作业') or not body or len(body.encode('utf-16-le')) // 2 > 2000:
        raise ApiError(400, '请选择评论或作业，内容需为 1–2000 字。')
    return int(kind == '作业'), body


def usage_values(values):
    totals = tuple(integer(values[field], 0, 1_000_000_000) for field in USAGE_FIELDS)
    requests, completed, failed, cancelled, reported, _, _ = totals
    if completed + failed + cancelled > requests or reported > completed + failed + cancelled:
        raise ApiError(400, '完成、失败及取消的次数合计不能超过请求数，用量上报次数不能超过已结束的请求数。')
    return totals


def day_key(value):
    try:
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError()
    except ValueError:
        raise ApiError(400, '日期格式需为 YYYY-MM-DD。') from None
    return value
