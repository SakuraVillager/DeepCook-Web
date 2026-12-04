import json
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).parents[1] / 'server'))
from ai import DecisionStream, chat_events, event


MARKUP = '''我发现两处需要确认。
<decision question="先处理哪项？" multi="true">
<option description="删除多余条目">删除&quot;大肉&quot;这一项</option>
<option>把份量改成两人份</option>
</decision>
确定后我再调整。'''
PATCH = '\n```deepcook-revision\n{"notes":["保留文本 <decision> 与 </decision>"]}\n```\n'


class DecisionOutputTests(unittest.TestCase):
    def test_choices_are_readable_even_when_tags_are_split_between_chunks(self):
        for split in range(len(MARKUP) + 1):
            with self.subTest(split=split):
                formatter = DecisionStream()
                pieces = [formatter.feed(MARKUP[:split]), formatter.feed(MARKUP[split:]), formatter.feed(final=True)]
                reply = ''.join(pieces)
                self.assertNotIn('<decision', reply)
                self.assertNotIn('<option', reply)
                self.assertNotIn('</decision', reply)
                self.assertIn('我发现两处需要确认。', reply)
                self.assertIn('先处理哪项？', reply)
                self.assertIn('1. 删除"大肉"这一项（删除多余条目）', reply)
                self.assertIn('2. 把份量改成两人份', reply)
                self.assertTrue(reply.endswith('确定后我再调整。'))

    def test_incomplete_markup_keeps_completed_options(self):
        formatter = DecisionStream()
        reply = formatter.feed(MARKUP.split('<option>')[0]) + formatter.feed(final=True)
        self.assertIn('1. 删除', reply)
        self.assertNotIn('<option', reply)

    def test_gateway_keeps_diagnostics_and_preserves_revision_json(self):
        original = MARKUP + PATCH
        record = {'route': 'inline', 'output': ''}

        def upstream():
            for char in original:
                yield event('delta', text=char)
            yield event('done', truncated=False)

        packets = [json.loads(packet) for packet in chat_events(upstream(), record, {})]
        reply = ''.join(packet.get('text', '') for packet in packets)
        self.assertEqual(packets[-1]['type'], 'done')
        self.assertEqual(record['output'], original)
        self.assertEqual(record['route'], 'revision')
        self.assertIn('1. 删除', reply)
        self.assertIn(PATCH, reply)
        self.assertNotIn('question="先处理哪项？"', reply)


if __name__ == '__main__':
    unittest.main()
