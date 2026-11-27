"""Generate Android's rule constants from the web's shared recommendation vocabulary.
Usage: python3 tools/sync-food-rules.py /path/to/DeepCook
"""
import json
import sys
from pathlib import Path

rules = json.loads((Path(__file__).resolve().parents[1] / 'src/data/food-rules.json').read_text())

def quote(value):
    return json.dumps(value, ensure_ascii=False).replace('$', '\\$')

def kotlin(value):
    if isinstance(value, dict):
        return 'mapOf(\n' + ',\n'.join('        ' + quote(k) + ' to ' + kotlin(v) for k, v in value.items()) + '\n    )'
    if isinstance(value, list):
        return 'listOf(' + ', '.join(quote(v) for v in value) + ')'
    return str(value) if isinstance(value, int) else quote(value)

content = '// Generated from DeepCook-Web/src/data/food-rules.json by tools/sync-food-rules.py.\n'
content += 'package com.deepcook.app.core.model\n\ninternal object FoodRules {\n'
content += ''.join('    val ' + key + ' = ' + kotlin(value) + '\n' for key, value in rules.items()) + '}\n'
path = Path(sys.argv[1]) / 'app/src/main/java/com/deepcook/app/core/model/FoodRules.kt'
path.write_text(content)
fixture = Path(__file__).resolve().parents[1] / 'tests/fixtures/food-recommendations.json'
fixture_target = Path(sys.argv[1]) / 'app/src/test/resources/food-recommendations.json'
fixture_target.parent.mkdir(parents=True, exist_ok=True)
fixture_target.write_bytes(fixture.read_bytes())
