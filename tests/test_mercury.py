"""Provider contract tests; no real key, network, or ledger is used."""
import json
import os
import unittest
from unittest.mock import patch
from urllib.error import URLError
import intelligence


class FakeResponse:
    def __init__(self, content):
        self.content = content
    def __enter__(self): return self
    def __exit__(self, *_): pass
    def read(self, _limit):
        return json.dumps({'choices': [{'message': {'content': self.content}}]}).encode()


def response(**updates):
    draft = {'intent':'payment','customer':'Ramesh','use_previous_customer':False,
             'sale_rupees':None,'paid_rupees':'5,000.50'}
    draft.update(updates)
    return FakeResponse(json.dumps(draft))


class MercuryContractTests(unittest.TestCase):
    def test_no_key_does_not_call_network(self):
        with patch.dict(os.environ, {'INCEPTION_API_KEY':''}), patch('urllib.request.urlopen') as urlopen:
            self.assertFalse(intelligence.interpret_mercury('Ramesh pays 5000')['model_used'])
            urlopen.assert_not_called()

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_money_and_context_and_endpoint(self):
        with patch('urllib.request.urlopen', return_value=response()) as urlopen:
            result = intelligence.interpret_mercury('Ramesh ki payment aa gayi', 'Meena Gupta')
        self.assertEqual(result['draft']['paid_paise'], 500050)
        self.assertFalse(result['draft']['use_previous_customer'])
        req = urlopen.call_args.args[0]
        self.assertEqual(req.full_url, 'https://api.inceptionlabs.ai/v1/chat/completions')
        payload = json.loads(req.data)
        context = json.loads(payload['messages'][1]['content'])
        self.assertEqual(context['previous_customer'], 'Meena Gupta')
        self.assertEqual(payload['model'], 'mercury-2')

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_context_never_overrides_explicit_customer(self):
        with patch('urllib.request.urlopen', return_value=response(use_previous_customer=True)):
            d = intelligence.interpret_mercury('Ramesh ne diye', 'Meena Gupta')['draft']
        self.assertEqual(d['customer'], 'Ramesh')
        self.assertFalse(d['use_previous_customer'])

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_invalid_model_amounts_are_rejected(self):
        for value in (-1, '100.001', '1e3', True, '1000000001', [], 'NaN'):
            with self.subTest(value=value), patch('urllib.request.urlopen', return_value=response(paid_rupees=value)):
                self.assertFalse(intelligence.interpret_mercury('payment')['model_used'])

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_bad_intent_and_malformed_content_fail_closed(self):
        for fake in (response(intent='delete'), FakeResponse(None), FakeResponse('{broken')):
            with self.subTest(fake=fake.content), patch('urllib.request.urlopen', return_value=fake):
                self.assertFalse(intelligence.interpret_mercury('payment')['model_used'])

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_network_error_is_not_a_draft(self):
        with patch('urllib.request.urlopen', side_effect=URLError('offline')):
            result = intelligence.interpret_mercury('payment')
        self.assertFalse(result['model_used'])
        self.assertNotIn('draft', result)

    @patch.dict(os.environ, {'INCEPTION_API_KEY':'test-only'})
    def test_unknown_intent_stays_unknown(self):
        with patch('urllib.request.urlopen', return_value=response(intent='unknown',paid_rupees=None)):
            self.assertEqual(intelligence.interpret_mercury('I paid Ramesh')['draft']['type'], 'unknown')

if __name__ == '__main__': unittest.main()
