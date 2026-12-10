from pathlib import Path
import sys
from tempfile import TemporaryDirectory
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / 'server'))
from errors import ApiError
from provider import Provider, ProviderSettings, ZHIPU_ENDPOINT


CLOUDFLARE_MODEL = '@cf/deepseek-ai/deepseek-v4.1-flash-1017'
CLOUDFLARE_ENDPOINT = 'https://api.cloudflare.com/client/v4/accounts/account-id/ai/v1'


class ProviderSettingsTests(unittest.TestCase):
    def test_cloudflare_model_survives_test_save_and_reload(self):
        with TemporaryDirectory() as directory:
            path = Path(directory) / 'provider.json'
            fallback = Provider(ZHIPU_ENDPOINT, 'glm-4.7-flash', 'test-key')
            settings = ProviderSettings(path, fallback, [CLOUDFLARE_ENDPOINT])
            form = {'endpoint': CLOUDFLARE_ENDPOINT, 'model': f' {CLOUDFLARE_MODEL} ', 'apiKey': 'cf-test-key'}
            expected = Provider(CLOUDFLARE_ENDPOINT + '/chat/completions', CLOUDFLARE_MODEL, 'cf-test-key')

            self.assertEqual(settings.prepare(form), expected)
            settings.update(form, lambda provider: self.assertEqual(provider, expected))
            self.assertEqual(ProviderSettings(path, fallback).current(), expected)
            self.assertEqual(ProviderSettings(path.with_name('default.json'), expected).current(), expected)

    def test_invalid_model_ids_are_still_rejected(self):
        with TemporaryDirectory() as directory:
            fallback = Provider(ZHIPU_ENDPOINT, 'glm-4.7-flash', 'test-key')
            settings = ProviderSettings(Path(directory) / 'provider.json', fallback)
            for model in ('@cf/', '@cf/deepseek-ai/', '@cf//model', '@bad/org/model', '@cf/org/model extra', 'x' * 97):
                with self.subTest(model=model), self.assertRaises(ApiError):
                    settings.prepare({'endpoint': ZHIPU_ENDPOINT, 'model': model, 'apiKey': ''})
