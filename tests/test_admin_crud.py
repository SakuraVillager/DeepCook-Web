import http.client
import io
import json
from pathlib import Path
import sys
import tempfile
from threading import Thread
import unittest
from unittest.mock import patch
from wsgiref.simple_server import make_server, WSGIRequestHandler

from PIL import Image

sys.path.insert(0, str(Path(__file__).parents[1] / 'server'))
from admin import ADMIN_PATH
from ai import AIApp, DailyQuota
from community import CommunityApp, PREFIX

ORIGIN = 'https://admin.example.com'
TOKEN = 'f' * 64
PASSWORD = 'temporary test password'


class Quiet(WSGIRequestHandler):
    def log_message(self, *_args):
        pass


class AdminCrudTests(unittest.TestCase):
    def setUp(self):
        folder = Path(self.enterContext(tempfile.TemporaryDirectory()))
        database = folder / 'community.sqlite3'
        self.community = CommunityApp(database, ['recipe-a'], [ORIGIN], rate_limits=False, reserve_bytes=0, provision_token=TOKEN)
        self.addCleanup(self.community.db.close)
        self.server = make_server('127.0.0.1', 0, self.community, handler_class=Quiet)
        Thread(target=self.server.serve_forever, daemon=True).start()
        self.addCleanup(self.server.server_close)
        self.addCleanup(self.server.shutdown)
        self.enterContext(patch('admin.HTTPConnection', lambda _host, _port, **options:
                                http.client.HTTPConnection('127.0.0.1', self.server.server_port, **options)))
        self.quota = DailyQuota(folder / 'usage.sqlite3', 200)
        with self.community.lock:
            self.admin_id, _, _ = self.community.accounts.insert_account('operator', self.community.accounts.password(PASSWORD), '管理员')
        self.gateway = AIApp(database, self.quota, None, [ORIGIN], admins=[self.admin_id],
                             admin_origin=ORIGIN, provision_token=TOKEN)
        _, headers, _ = self.request(self.gateway, ADMIN_PATH + '/login', 'POST', {'username': 'operator', 'password': PASSWORD})
        self.cookie = headers['Set-Cookie'].split(';')[0]

    def request(self, app, path, method='GET', data=None, **headers):
        endpoint, _, query = path.partition('?')
        raw = data if isinstance(data, bytes) else json.dumps(data).encode() if data is not None else b''
        environ = {
            'PATH_INFO': endpoint, 'QUERY_STRING': query, 'REQUEST_METHOD': method,
            'CONTENT_LENGTH': str(len(raw)), 'CONTENT_TYPE': 'image/jpeg' if isinstance(data, bytes) else 'application/json',
            'wsgi.input': io.BytesIO(raw), 'HTTP_ORIGIN': ORIGIN, 'REMOTE_ADDR': '127.0.0.1', **headers,
        }
        result = {}

        def start(status, props):
            result.update(status=int(status.split()[0]), headers=dict(props))

        payload = b''.join(app(environ, start))
        content = json.loads(payload) if payload and result['headers']['Content-Type'].startswith('application/json') else payload
        return result['status'], result['headers'], content

    def admin(self, path, data=None, status=200):
        actual, _, content = self.request(self.gateway, ADMIN_PATH + path, 'GET' if data is None else 'POST', data, HTTP_COOKIE=self.cookie)
        self.assertEqual(actual, status, content)
        return content

    def rows(self, table):
        return self.admin('/database/rows?table=' + table)['rows']

    def mutate(self, table, operation, values=None, key=None, status=200):
        return self.admin('/database/rows', {'table': table, 'operation': operation, 'key': key or {}, 'values': values or {}}, status)

    def test_managed_user_create_edit_revoke_and_delete(self):
        credentials = {'username': 'newcook', 'password': PASSWORD}
        user = self.admin('/users/create', credentials)
        account_id = user['id']
        status, headers, _ = self.request(self.community, PREFIX + '/auth/login', 'POST', {**credentials, 'claimGuest': False})
        self.assertEqual(status, 200)
        cookie = headers['Set-Cookie'].split(';')[0]
        self.mutate('ratings', 'create', {'recipe': 'recipe-a', 'username': 'newcook', 'score': 7})
        post = {'id': 'post-e013ec54-8ca7-4459-bac0-87ed18ad12be', 'recipe': 'recipe-a', 'username': 'newcook', 'kind': '评论', 'body': '口味不错。'}
        self.mutate('posts', 'create', post)
        self.mutate('posts', 'create', post)
        self.assertEqual(len(self.rows('posts')), 1)
        self.mutate('ai_account_access', 'create', {'account_id': account_id, 'enabled': True, 'daily_limit': 5})

        data = {'id': account_id, 'username': 'updated', 'displayName': '新昵称', 'password': ''}
        self.admin('/users/update', data)
        _, _, synced = self.request(self.community, PREFIX + '/account/data', HTTP_COOKIE=cookie)
        self.assertEqual(synced['data']['profile']['name'], '新昵称')
        self.assertEqual(synced['revision'], 1)
        self.admin('/users/update', {**data, 'password': 'new password'})
        _, _, session = self.request(self.community, PREFIX + '/auth/session', HTTP_COOKIE=cookie)
        self.assertIsNone(session['account'])
        self.admin('/users/delete', {'id': self.admin_id}, 403)
        self.admin('/users/delete', {'id': account_id})
        self.admin('/users/delete', {'id': account_id})
        self.assertFalse(self.admin('/users?search=updated')['users'])
        for table in ('ratings', 'posts', 'ai_account_access', 'account_data'):
            self.assertFalse([row for row in self.rows(table) if row.get('account_id') != self.admin_id])

    def test_community_records_edit_exact_row_and_remove_submission_photo(self):
        for guest, score in [('a' * 64, 3), ('b' * 64, 6)]:
            status, _, _ = self.request(self.community, PREFIX + '/recipes/recipe-a/rating', 'PUT', {'score': score},
                                        HTTP_AUTHORIZATION='Bearer ' + guest)
            self.assertEqual(status, 200)
        target = next(row for row in self.rows('ratings') if row['score'] == 3)
        self.assertNotIn('owner', target)
        key = {name: target[name] for name in ('recipe', 'record_key')}
        self.mutate('ratings', 'update', {'score': 8}, key)
        self.assertEqual(sorted(row['score'] for row in self.rows('ratings')), [6, 8])
        self.mutate('ratings', 'update', {'score': 11}, key, status=400)
        self.mutate('ratings', 'delete', key=key)
        self.assertEqual([row['score'] for row in self.rows('ratings')], [6])

        owner = 'Bearer ' + 'a' * 64
        post_id = 'post-50d1bda4-9cbc-4c5e-afae-e9075e9689e1'
        image = io.BytesIO()
        Image.new('RGB', (1200, 900), '#b36246').save(image, 'JPEG')
        status, _, photo = self.request(self.community, PREFIX + '/recipes/recipe-a/uploads/' + post_id, 'PUT',
                                        image.getvalue(), HTTP_AUTHORIZATION=owner)
        self.assertEqual(status, 200, photo)
        status, _, _ = self.request(self.community, PREFIX + '/recipes/recipe-a/posts', 'POST',
                                    {'id': post_id, 'submission': True, 'photo': True, 'text': '作业'},
                                    HTTP_AUTHORIZATION=owner)
        self.assertEqual(status, 200)
        self.assertEqual(len(self.rows('photos')), 1)
        self.mutate('posts', 'update', {'kind': '评论', 'body': '修改后的评论', 'removePhoto': False}, {'id': post_id})
        self.assertEqual(self.rows('posts')[0]['body'], '修改后的评论')
        self.assertFalse(self.rows('photos'))
        self.assertEqual(self.request(self.community, photo['photoUrl'])[0], 404)
        self.mutate('posts', 'delete', key={'id': post_id})
        self.assertFalse(self.rows('posts'))

    def test_usage_and_access_manage_rows_only_for_admin(self):
        usage = {'day': '2025-10-12', 'requests': 3, 'completed': 1, 'failed': 0, 'cancelled': 0,
                 'usage_reported': 1, 'input_tokens': 23, 'output_tokens': 40}
        data = {'table': 'ai_daily_usage', 'operation': 'create', 'key': {}, 'values': usage}
        path = ADMIN_PATH + '/database/rows'
        self.assertEqual(self.request(self.gateway, path, 'POST', data)[0], 401)
        self.assertEqual(self.request(self.gateway, path, 'POST', data, HTTP_COOKIE=self.cookie, HTTP_ORIGIN='https://other.example.com')[0], 403)
        self.mutate('ai_daily_usage', 'create', usage)
        self.mutate('ai_daily_usage', 'create', usage, status=409)
        day = usage.pop('day')
        self.mutate('ai_daily_usage', 'update', {**usage, 'completed': 4}, {'day': day}, 400)
        self.mutate('ai_daily_usage', 'update', {**usage, 'completed': 2}, {'day': day})
        self.assertEqual(self.rows('ai_daily_usage')[0]['completed'], 2)
        self.mutate('ai_daily_usage', 'delete', key={'day': day})
        self.assertFalse(self.rows('ai_daily_usage'))

        key = {'account_id': self.admin_id}
        self.mutate('ai_account_access', 'create', {**key, 'enabled': True, 'daily_limit': 5})
        self.mutate('ai_account_access', 'update', {'enabled': False, 'daily_limit': 9}, key)
        self.assertEqual(self.rows('ai_account_access')[0]['daily_limit'], 9)
        self.mutate('ai_account_access', 'delete', key=key)
        self.assertFalse(self.rows('ai_account_access'))
        self.mutate('account_data', 'delete', key=key, status=405)


if __name__ == '__main__':
    unittest.main()
