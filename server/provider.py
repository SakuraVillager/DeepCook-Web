"""Server-only AI provider configuration and validated outbound destinations."""
from dataclasses import dataclass
from http.client import HTTPSConnection
from ipaddress import ip_address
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
MODEL = re.compile(r'[-a-zA-Z0-9_.:/]{1,96}')


def checked_url(value):
    url = urlsplit(value)
    if (url.scheme != 'https' or not url.hostname or url.netloc != url.hostname
            or not re.fullmatch(r'[a-z0-9.-]+', url.hostname) or not url.path
            or url.query or url.fragment):
        raise ValueError('AI endpoints must be HTTPS URLs with a hostname and path')
    return url


class PublicHTTPSConnection(HTTPSConnection):
    """Verify TLS against the DNS name and connect to a validated public address."""

    def connect(self):
        last_error = None
        deadline = time.monotonic() + self.timeout
        addresses = socket.getaddrinfo(self.host, self.port, type=socket.SOCK_STREAM)
        for family, kind, protocol, _, address in addresses:
            destination = ip_address(address[0])
            destination = getattr(destination, 'ipv4_mapped', None) or destination
            if not destination.is_global or destination.is_multicast:
                continue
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
            self.endpoints.setdefault(endpoint, (parts.hostname, ''))
        if (fallback.endpoint not in self.endpoints or not MODEL.fullmatch(fallback.model)
                or (fallback.api_key and not valid_key(fallback.api_key))):
            raise ValueError('Invalid default AI provider')
        self.saved = self._load() if self.path.exists() else fallback

    def _load(self):
        source = json.loads(self.path.read_text())
        if (source['endpoint'] not in self.endpoints or not MODEL.fullmatch(source['model'])
                or (source['api_key'] and not valid_key(source['api_key']))):
            raise ValueError('Invalid stored AI provider')
        return Provider(source['endpoint'], source['model'], source['api_key'])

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

    def update(self, data):
        endpoint, model, key = data['endpoint'], data['model'], data['apiKey']
        if not isinstance(endpoint, str) or endpoint not in self.endpoints:
            raise ApiError(400, '请选择服务器允许的 HTTPS 端点。')
        if not isinstance(model, str) or not MODEL.fullmatch(model.strip()):
            raise ApiError(400, '请输入有效的平台模型 ID。')
        if not isinstance(key, str) or (key.strip() and not valid_key(key.strip())):
            raise ApiError(400, 'API Key 格式不正确。')
        key = key.strip()
        with self.lock:
            if endpoint != self.saved.endpoint and not key:
                raise ApiError(400, '切换端点时需要填写该平台的新 API Key。')
            updated = Provider(endpoint, model.strip(), key or self.saved.api_key)
            with tempfile.NamedTemporaryFile(mode='w', dir=self.path.parent, delete=False) as staged:
                temporary = Path(staged.name)
                try:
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
