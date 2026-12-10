"""Server-only AI provider configuration and validated outbound destinations."""
from dataclasses import dataclass
from http.client import HTTPSConnection
from ipaddress import ip_address, ip_network
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit
import json
import os
import re
import socket
import ssl
import tempfile
import time

from errors import ApiError

ZHIPU_ENDPOINT = 'https://open.bigmodel.cn/api/paas/v4/chat/completions'
DEEPSEEK_ENDPOINT = 'https://api.deepseek.com/chat/completions'
DEFAULT_ENDPOINTS = {
    ZHIPU_ENDPOINT: ('智谱', 'glm-4.7-flash'),
    DEEPSEEK_ENDPOINT: ('DeepSeek', 'deepseek-chat'),
}
MODEL = re.compile(
    r'(?=.{1,96}\Z)'
    r'(?:[-a-zA-Z0-9_.:/]+|@cf/[a-zA-Z0-9][a-zA-Z0-9_.-]*/[a-zA-Z0-9][a-zA-Z0-9_.-]*)'
)
HOST_LABEL = re.compile(r'[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?')
PATH = re.compile(r"/[A-Za-z0-9._~!$&'()*+,;=:@%/-]*")
GLOBAL_IPV6 = ip_network('2000::/3')


def checked_url(value):
    if not isinstance(value, str) or len(value) > 512 or any(not 33 <= ord(c) <= 126 for c in value):
        raise ValueError('Invalid AI endpoint')
    url = urlsplit(value)
    host = url.hostname or ''
    labels = host.split('.')
    if (url.scheme != 'https' or url.netloc.lower() not in (host, host + ':443')
            or len(labels) < 2 or len(host) > 253 or labels[-1].isdigit()
            or labels[-1] in ('localhost', 'local', 'internal', 'test', 'invalid', 'example', 'onion')
            or not all(HOST_LABEL.fullmatch(label) for label in labels)
            or (url.path and not PATH.fullmatch(url.path)) or '?' in value or '#' in value):
        raise ValueError('AI endpoints must be public HTTPS URLs')
    path = url.path
    if not path.strip('/') or re.search(r'/v\d+/?$', path):
        path = path.rstrip('/') + '/chat/completions'
    return url._replace(netloc=host, path=path)


def public_addresses(host, port):
    addresses = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    if not addresses:
        raise OSError('AI endpoint could not be resolved')
    for _, _, _, _, address in addresses:
        destination = ip_address(address[0])
        destination = getattr(destination, 'ipv4_mapped', None) or destination
        if (not destination.is_global or destination.is_multicast or destination.is_reserved
                or (destination.version == 6 and (destination not in GLOBAL_IPV6 or destination.sixtofour))):
            raise OSError('AI endpoint must resolve to public addresses')
    return addresses


class PublicHTTPSConnection(HTTPSConnection):
    """Verify TLS against the DNS name and connect to a validated public address."""

    def connect(self):
        last_error = None
        deadline = time.monotonic() + self.timeout
        addresses = public_addresses(self.host, self.port)
        for family, kind, protocol, _, address in addresses:
            raw = socket.socket(family, kind, protocol)
            try:
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('AI connection timed out')
                raw.settimeout(remaining)
                raw.connect(address)
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    raise TimeoutError('AI connection timed out')
                raw.settimeout(remaining)
                self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
                self.sock.settimeout(self.timeout)
                return
            except OSError as failure:
                raw.close()
                last_error = failure
        if last_error:
            raise last_error
        raise OSError('AI endpoint has no public destination')


@dataclass(frozen=True)
class Provider:
    endpoint: str
    model: str
    api_key: str

    def open(self, timeout):
        return PublicHTTPSConnection(checked_url(self.endpoint).hostname, timeout=timeout, context=ssl.create_default_context())


class ProviderSettings:
    def __init__(self, path, fallback, extra_endpoints=()):
        self.path = Path(path)
        self.lock = Lock()
        self.endpoints = dict(DEFAULT_ENDPOINTS)
        for endpoint in extra_endpoints:
            parts = checked_url(endpoint)
            self.endpoints.setdefault(parts.geturl(), (parts.hostname, ''))
        if not MODEL.fullmatch(fallback.model) or (fallback.api_key and not valid_key(fallback.api_key)):
            raise ValueError('Invalid default AI provider')
        fallback = Provider(checked_url(fallback.endpoint).geturl(), fallback.model, fallback.api_key)
        self.saved = self._load() if self.path.exists() else fallback

    def _load(self):
        source = json.loads(self.path.read_text())
        if not MODEL.fullmatch(source['model']) or (source['api_key'] and not valid_key(source['api_key'])):
            raise ValueError('Invalid stored AI provider')
        return Provider(checked_url(source['endpoint']).geturl(), source['model'], source['api_key'])

    def current(self):
        with self.lock:
            return self.saved

    def summary(self):
        active = self.current()
        return {
            'endpoint': active.endpoint,
            'model': active.model,
            'hasKey': bool(active.api_key),
            'providers': [
                {'endpoint': endpoint, 'label': info[0], 'defaultModel': info[1]}
                for endpoint, info in self.endpoints.items()
            ],
        }

    def prepare(self, data, current=None):
        current = self.current() if current is None else current
        endpoint, model, key = data['endpoint'], data['model'], data['apiKey']
        try:
            url = checked_url(endpoint.strip() if isinstance(endpoint, str) else endpoint)
        except ValueError:
            raise ApiError(400, '请输入公网 HTTPS API 地址。') from None
        endpoint = url.geturl()
        if not isinstance(model, str) or not MODEL.fullmatch(model.strip()):
            raise ApiError(400, '请输入有效的平台模型 ID。')
        if not isinstance(key, str) or (key.strip() and not valid_key(key.strip())):
            raise ApiError(400, 'API Key 格式不正确。')
        key = key.strip()
        if endpoint != current.endpoint and not key:
            raise ApiError(400, '切换端点时需要填写该平台的新 API Key。')
        if endpoint != current.endpoint and endpoint not in self.endpoints:
            try:
                public_addresses(url.hostname, 443)
            except OSError:
                raise ApiError(400, '无法解析端点域名，或域名指向了内网地址。') from None
        return Provider(endpoint, model.strip(), key or current.api_key)

    def update(self, data, verify):
        current = self.current()
        updated = self.prepare(data, current)
        verify(updated)
        with self.lock:
            if self.saved is not current:
                raise ApiError(409, '模型连接已在其他页面更新，请刷新后重试。')
            staged = tempfile.NamedTemporaryFile(mode='w', dir=self.path.parent, delete=False)
            temporary = Path(staged.name)
            try:
                with staged:
                    json.dump({'endpoint': updated.endpoint, 'model': updated.model, 'api_key': updated.api_key}, staged)
                    staged.flush()
                    os.fsync(staged.fileno())
                # NamedTemporaryFile is created with mode 0600.
                temporary.replace(self.path)
            finally:
                temporary.unlink(missing_ok=True)
            self.saved = updated


def valid_key(value):
    return 1 <= len(value) <= 512 and all(33 <= ord(char) <= 126 for char in value)
