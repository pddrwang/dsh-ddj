#!/usr/bin/env python3.12
"""叮咚鸡后端 · 安全策略加载。

security_policy.py 与 dashboard_server.py 同目录，动态装载后以 SECURITY 暴露，
供主模块与各域模块共用（脱敏、来源校验、密钥库读取）。
"""

import importlib.util
from pathlib import Path

_SPEC = importlib.util.spec_from_file_location('ddj_security_policy', Path(__file__).with_name('security_policy.py'))
SECURITY = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(SECURITY)
